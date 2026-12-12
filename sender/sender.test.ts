import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readdir } from "node:fs/promises";
import { rmSync, readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { MAX_BATCH_BYTES, Sender, ship, heartbeat, startShipper, requestLine, type SenderOptions } from "./sender.ts";

const tmp = () => mkdtemp(join(tmpdir(), "sender-"));

// A stub ingest: writes a batch only if its key is absent (201), answers 200 if held.
async function ingest(refuse = false) {
  const held = new Map<string, Buffer>();
  const beats: Record<string, unknown>[] = [];
  const srv = createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const u = new URL(req.url!, "http://x");
    if (u.pathname === "/heartbeat") { beats.push(JSON.parse(Buffer.concat(parts).toString())); res.writeHead(204).end(); return; }
    if (refuse) { res.writeHead(403).end(); return; }
    const key = u.searchParams.get("key")!;
    if (held.has(key)) { res.writeHead(200).end(); return; }
    held.set(key, Buffer.concat(parts));
    res.writeHead(201).end();
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  const ids = () => [...held.values()].flatMap((b) => zstdDecompressSync(b).toString().trim().split("\n").map((l) => JSON.parse(l).event_id)).sort();
  return { held, beats, url, ids, stop: () => srv.close() };
}

const opts = async (over: Partial<SenderOptions> = {}): Promise<SenderOptions> => ({
  dir: await tmp(), writer: "gw1", scope: { org: "o1", ws: "w1" }, batchSeconds: 60, batchBytes: 1 << 20, spoolBytes: 1 << 24, ...over,
});
const req = (i: number) => ({ gateway_request_id: `r${i}`, model: "m", request_body: { messages: [{ role: "user", content: `made-up ${i}` }] } });
const ids = (n: number) => Array.from({ length: n }, (_, i) => `r${i}`).sort();

test("every captured line lands once; a second pass sends nothing", async (t) => {
  const g = await ingest();
  t.after(g.stop);
  const s = new Sender(await opts({ batchBytes: 400 }));
  for (let i = 0; i < 20; i++) s.capture(req(i));
  s.cut(true);
  await new Promise((r) => setTimeout(r, 100)); // cuts made inside capture finish their fsync off the request path
  const so = { ingestUrl: g.url, token: "tok" };
  assert.ok((await ship(s, so)).sent > 1);
  assert.deepEqual(g.ids(), ids(20));
  assert.deepEqual(await ship(s, so), { sent: 0, held: 0, kept: 0, stuck: 0 });
  assert.equal(await heartbeat(s, so), 204);
  assert.deepEqual(g.beats[0], { writer: "gw1", spoolBytes: 0, seen: 20, notTaken: 0, failed: 0, stuck: 0 });
});

test("a killed shipper loses no line and retries the same key", async (t) => {
  const g = await ingest();
  t.after(g.stop);
  const s = new Sender(await opts());
  for (let i = 0; i < 5; i++) s.capture(req(i));
  const key = s.cut(true);
  const dying: typeof fetch = async (u, i) => { await fetch(u, i); throw new Error("killed"); };
  assert.equal((await ship(s, { ingestUrl: g.url, token: "tok", fetch: dying })).kept, 1);
  assert.deepEqual(await readdir(join(s.o.dir, "cut")), [`${key!.replaceAll("/", "!")}.jsonl`]);
  assert.equal((await ship(s, { ingestUrl: g.url, token: "tok" })).held, 1);
  assert.deepEqual(g.ids(), ids(5));
  assert.equal(g.held.size, 1);
});

test("a killed sender process loses no line written to the spool", async (t) => {
  const g = await ingest();
  t.after(g.stop);
  const o = await opts();
  const s1 = new Sender(o);
  for (let i = 0; i < 3; i++) s1.capture(req(i));
  const s2 = new Sender(o); // s1 died without a cut
  s2.capture(req(3));
  s2.cut(true);
  await ship(s2, { ingestUrl: g.url, token: "tok" });
  assert.deepEqual(g.ids(), ids(4));
});

test("the request is never slowed or failed: ingest unreachable, spool unwritable", async () => {
  const s = new Sender(await opts({ batchBytes: 2000 }));
  const t0 = performance.now();
  for (let i = 0; i < 2000; i++) s.capture(req(i));
  const perLine = (performance.now() - t0) / 2000;
  assert.ok(perLine < 0.5, `capture took ${perLine} ms a line`);
  s.cut(true);
  await new Promise((r) => setTimeout(r, 100));
  const r = await ship(s, { ingestUrl: "http://127.0.0.1:1", token: "tok" });
  assert.ok(r.kept > 0 && r.sent === 0);
  assert.equal(s.counts.taken, 2000);
  const bad = new Sender(await opts());
  (bad.o as { dir: string }).dir = "/proc/no-such-dir";
  assert.doesNotThrow(() => bad.capture(req(1)));
  assert.equal(bad.counts.failed, 1);
});

test("past the spool cap a line is not taken and is counted; counts survive a restart", async () => {
  const o = await opts({ spoolBytes: 300 });
  const s = new Sender(o);
  for (let i = 0; i < 10; i++) s.capture(req(i));
  assert.ok(s.counts.notTaken > 0 && s.counts.taken > 0);
  s.cut(true);
  assert.deepEqual(new Sender(o).counts.seen, 10);
});

test("a batch open past its time is cut on tick, with that time in its key", async () => {
  let now = new Date("2026-12-07T10:59:30Z");
  const s = new Sender(await opts({ now: () => now }));
  s.capture(req(1));
  now = new Date("2026-12-07T11:00:31Z");
  s.tick();
  const [f] = await readdir(join(s.o.dir, "cut"));
  assert.match(f!, /hr=11!110031000-gw1-/);
  assert.match(f!, /\.part$/, "tick does not wait for the fsync: it runs on the gateway's event loop");
  await new Promise((r) => setTimeout(r, 100));
  assert.match((await readdir(join(s.o.dir, "cut")))[0]!, /\.jsonl$/);
});

test("no batch is over what every ingest takes, whatever batchBytes says", async () => {
  const s = new Sender(await opts({ batchBytes: 100_000_000, spoolBytes: 1_000_000_000 }));
  for (let i = 0; i < 12; i++) s.capture({ ...req(i), reply: "x".repeat(1_500_000) });
  s.cut(true);
  await new Promise((r) => setTimeout(r, 200));
  const sizes = (await readdir(join(s.o.dir, "cut"))).map((f) => statSync(join(s.o.dir, "cut", f)).size);
  assert.equal(s.counts.taken, 12);
  assert.ok(sizes.length > 1 && Math.max(...sizes) <= MAX_BATCH_BYTES, `batches of ${sizes}`);
});

test("a short write (a disk filling up) is counted failed and leaves no half line", async () => {
  const dir = await tmp();
  // a file-size limit of 1024 bytes makes the kernel write the line that crosses it short, as a full disk does
  const code = `
    import { Sender } from ${JSON.stringify(new URL("./sender.ts", import.meta.url).href)};
    process.on("SIGXFSZ", () => {});
    const s = new Sender({ dir: ${JSON.stringify(dir)}, writer: "gw1", scope: { org: "o1", ws: "w1" }, batchSeconds: 60, batchBytes: 1e6, spoolBytes: 1e7 });
    for (const [i, n] of [100, 100, 900, 10].entries()) s.capture({ event_id: "r" + i, reply: "x".repeat(n) });
    console.log(JSON.stringify(s.counts));`;
  const out = execFileSync("bash", ["-c", 'ulimit -f 1; exec "$0" --input-type=module -e "$1"', process.execPath, code], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const counts = JSON.parse(out.trim());
  const text = readFileSync(join(dir, "open-gw1.jsonl"), "utf8");
  assert.deepEqual(text.trimEnd().split("\n").map((l) => JSON.parse(l).event_id), ["r0", "r1", "r3"]);
  assert.deepEqual([counts.seen, counts.taken, counts.failed], [4, 3, 1]);
});

test("two writers on one spool: a file the other shipper removed ends no pass, and the heartbeat still goes", async (t) => {
  const g = await ingest();
  t.after(g.stop);
  const s = new Sender(await opts());
  for (let i = 0; i < 2; i++) { s.capture(req(i)); s.cut(true); }
  const other: typeof fetch = async (u, i) => { // the other shipper sends and unlinks the same file first
    const r = await fetch(u, i);
    rmSync(join(s.o.dir, "cut", `${new URL(String(u)).searchParams.get("key")!.replaceAll("/", "!")}.jsonl`));
    return r;
  };
  assert.equal((await ship(s, { ingestUrl: g.url, token: "tok", fetch: other })).sent, 2);
});

test("the heartbeat goes even when the pass throws", async (t) => {
  const g = await ingest();
  t.after(g.stop);
  const s = new Sender(await opts({ batchSeconds: 0.01 }));
  s.tick = () => { throw new Error("a pass that fails"); };
  const stop = startShipper(s, { ingestUrl: g.url, token: "tok" });
  await new Promise((r) => setTimeout(r, 150));
  stop();
  assert.ok(s.counts.shipErrors > 0 && g.beats.length > 0);
});

test("a refused batch stays in the spool, inside the cap; a 5xx is kept", async (t) => {
  const g = await ingest(true);
  t.after(g.stop);
  const s = new Sender(await opts());
  s.capture(req(1));
  s.cut(true);
  assert.equal((await ship(s, { ingestUrl: g.url, token: "tok" })).stuck, 1);
  assert.equal((await readdir(join(s.o.dir, "cut"))).length, 1);
  await heartbeat(s, { ingestUrl: g.url, token: "tok" });
  assert.equal(g.beats[0]!.stuck, 1);
  const r = await ship(s, { ingestUrl: "http://x", token: "tok", fetch: async () => new Response(null, { status: 503 }) });
  assert.deepEqual(r, { sent: 0, held: 0, kept: 1, stuck: 0 });
});

test("an error in a shipper pass is counted and never ends the process", async () => {
  const s = new Sender(await opts({ batchSeconds: 0.01 }));
  rmSync(join(s.o.dir, "cut"), { recursive: true });
  const stop = startShipper(s, { ingestUrl: "http://127.0.0.1:1", token: "tok" });
  await new Promise((r) => setTimeout(r, 60));
  stop();
  assert.ok(s.counts.shipErrors > 0);
});

test("no token: the shipper refuses to start, never sending 'Bearer undefined'", async () => {
  const s = new Sender(await opts({ batchSeconds: 0.01 }));
  for (const token of [undefined, "", "  "])
    assert.throws(() => startShipper(s, { ingestUrl: "http://127.0.0.1:1", token: token as string }), /no token/);
});

test("the line: prompt_id and tools_id made at capture, missing fields flagged, identical lines get two ids", async () => {
  const tools = [{ type: "function", function: { name: "f", parameters: { b: 1, a: 2 } } }];
  const a = requestLine({ request_body: { messages: [{ role: "system", content: "be brief" }], tools }, model: "m" });
  const b = requestLine({ request_body: { system: "be brief", tools: [{ function: { parameters: { a: 2, b: 1 }, name: "f" }, type: "function" }] } });
  assert.equal(a.prompt_id, b.prompt_id);
  assert.equal(a.tools_id, b.tools_id);
  assert.deepEqual(a.flags, ["missing:event_id", "missing:conversation_id", "missing:end_user_id", "missing:requested_at", "missing:reply_or_error"]);
  const blocks = requestLine({ request_body: { system: [{ type: "text", text: "be brief", cache_control: { type: "ephemeral" } }] } });
  assert.equal(blocks.prompt_id, a.prompt_id, "a system prompt given as blocks hashes its text");
  const full = requestLine({ event_id: "e", conversation_id: "c", end_user_id: "u", model: "m", requested_at: "t", request_body: {}, error: "timeout" });
  assert.equal(full.flags, undefined);
  const s = new Sender(await opts());
  s.capture({ model: "m" });
  s.capture({ model: "m" });
  s.cut(true);
  const [f] = await readdir(join(s.o.dir, "cut"));
  const got = readFileSync(join(s.o.dir, "cut", f!), "utf8").trim().split("\n").map((l) => JSON.parse(l).event_id);
  assert.equal(new Set(got).size, 2);
});

test("prompt_id matches the shared cases (the daily build's rule); messages that are not a list lose no line", async () => {
  const cases = JSON.parse(readFileSync(new URL("./prompt-id.vectors.json", import.meta.url), "utf8")) as { name: string; request_body: object; prompt_id: string | null }[];
  for (const c of cases) assert.equal(requestLine({ request_body: c.request_body }).prompt_id ?? null, c.prompt_id, c.name);
  for (const messages of ["hi", {}, [null]]) assert.equal(requestLine({ request_body: { messages } }).prompt_id, undefined);
});

test("rawKey matches the shared vectors (bitloops ingress runs the same file against its rawKey)", async () => {
  const { rawKey } = await import("./raw-key.ts");
  const vectors = JSON.parse(readFileSync(new URL("./raw-key.vectors.json", import.meta.url), "utf8")) as { batch: any; key: string | null }[];
  for (const v of vectors) {
    const b = { ...v.batch, cutAt: new Date(v.batch.cutAt) };
    if (v.key === null) assert.throws(() => rawKey(b), JSON.stringify(v.batch));
    else assert.equal(rawKey(b), v.key);
  }
});

test("a cut left as .part by a kill is recovered and shipped; an unreadable counts file is counted and said", async (t) => {
  const g = await ingest();
  t.after(g.stop);
  const o = await opts();
  const s = new Sender(o);
  s.capture(req(1));
  s.cut(true);
  const { readdirSync, renameSync, writeFileSync } = await import("node:fs");
  const [f] = readdirSync(join(o.dir, "cut"));
  renameSync(join(o.dir, "cut", f!), join(o.dir, "cut", `${f}.part`));
  writeFileSync(join(o.dir, "counts-gw1.json"), "{half");
  const s2 = new Sender(o);
  assert.equal(s2.counts.countsLost, 1);
  await ship(s2, { ingestUrl: g.url, token: "tok" });
  assert.deepEqual(g.ids(), ["r1"]);
});
