import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile, appendFile, readFile, mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { run, type Config } from "./hook.ts";

type Piece = { chat_id: string; offset: number; end: number; cut_at: string; sessions: string[]; piece: string; protocol: string };

// A stub ingest: keeps each (chat id, offset) once; can be down, can answer a word, can ask for renewal.
async function ingest() {
  const pieces = new Map<string, Piece>();
  const st = { down: false, answer: "ok", renew: false, renewed: 0 };
  const srv = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    if (st.down) { res.writeHead(503).end(); return; }
    if (req.url === "/key/renew") { st.renewed++; res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ key: "bl_test_k2_newsecret" })); return; }
    const p = JSON.parse(raw) as Piece;
    const k = `${p.chat_id}:${p.offset}`;
    const held = pieces.has(k);
    if (!held) pieces.set(k, p);
    res.writeHead(held ? 200 : 201, { "content-type": "application/json" }).end(JSON.stringify({ answer: st.answer, renew: st.renew }));
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  return { pieces, st, url, stop: () => srv.close() };
}

async function setup() {
  const g = await ingest();
  const dir = await mkdtemp(join(tmpdir(), "hook-"));
  await writeFile(join(dir, "key"), "bl_test_k1_secret\n");
  const tp = join(dir, "transcript.jsonl");
  const c: Config = { dir, ingestUrl: g.url };
  return { g, dir, tp, c, input: { session_id: "host-session-1234", transcript_path: tp } };
}
const line = (o: object) => JSON.stringify(o) + "\n";

// Offsets per chat: unique, starting at 0, each piece starting where the last ended.
function gapFree(ps: Piece[]): boolean {
  const s = [...ps].sort((a, b) => a.offset - b.offset);
  return s.every((p, i) => p.offset === (i ? s[i - 1]!.end : 0) && p.end > p.offset);
}

test("a chat with no bitloops session id is never sent", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ text: "an ordinary chat" }));
  assert.equal((await run(s.input, s.c)).sent, 0);
  assert.equal(s.g.pieces.size, 0);
  assert.equal((await run({ session_id: "x" }, s.c)).note, "no transcript path");
});

test("each turn sends the new piece; offsets gap-free; half a line waits", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ text: "hello" }) + line({ tool: "status", result: "session ses_abc12345" }));
  assert.equal((await run(s.input, s.c)).sent, 1);
  await appendFile(s.tp, line({ text: "turn two" }) + '{"text":"half');
  assert.equal((await run(s.input, s.c)).sent, 1);
  await appendFile(s.tp, ' a line"}\n');
  assert.equal((await run(s.input, s.c)).sent, 1);
  assert.equal((await run(s.input, s.c)).sent, 0, "nothing new");
  const ps = [...s.g.pieces.values()];
  assert.equal(ps.length, 3);
  assert.ok(gapFree(ps));
  assert.equal(ps.map((p) => p.piece).join(""), await readFile(s.tp, "utf8"), "the pieces join to the chat");
  assert.deepEqual(ps[0]!.sessions, ["ses_abc12345"]);
  assert.ok(!ps[0]!.chat_id.includes("host-session"), "the host's session id never leaves the machine");
});

test("ingest down: the piece waits and is resent with the same offset and cut time; lands once", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ result: "ses_abc12345" }));
  s.g.st.down = true;
  const r = await run(s.input, s.c);
  assert.equal(r.sent, 0);
  assert.match(r.note!, /503/);
  await appendFile(s.tp, line({ text: "more" }));
  s.g.st.down = false;
  assert.equal((await run(s.input, s.c)).sent, 2, "the waiting piece, then the new one");
  const ps = [...s.g.pieces.values()];
  assert.ok(gapFree(ps));
  assert.equal(ps[0]!.end, Buffer.byteLength(line({ result: "ses_abc12345" })), "the waiting piece kept its bounds");
});

test("secrets are scrubbed on this machine; offsets count the original bytes", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  const text = line({ result: "ses_abc12345", cmd: "psql postgres://app:hunter2pass@db/x" });
  await writeFile(s.tp, text);
  await run(s.input, s.c);
  const [p] = [...s.g.pieces.values()];
  assert.ok(!p!.piece.includes("hunter2pass"));
  assert.equal(p!.end, Buffer.byteLength(text));
});

test("a second run of the same chat waits for the first", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ result: "ses_abc12345" }));
  const [a, b] = await Promise.all([run(s.input, s.c), run(s.input, s.c)]);
  assert.equal(a.sent + b.sent, 1);
  assert.equal(s.g.pieces.size, 1);
});

test("renewal swaps the key file; too_old stops sending", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ result: "ses_abc12345" }));
  s.g.st.renew = true;
  await run(s.input, s.c);
  assert.equal((await readFile(join(s.dir, "key"), "utf8")).trim(), "bl_test_k2_newsecret");
  s.g.st.renew = false;
  s.g.st.answer = "too_old";
  await appendFile(s.tp, line({ a: 1 }));
  const r = await run(s.input, s.c);
  assert.equal(r.answer, "too_old");
});

test("as the host runs it: bad input never fails the turn", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hook-"));
  await mkdir(dir, { recursive: true });
  const hook = fileURLToPath(new URL("./hook.ts", import.meta.url));
  for (const input of ["not json", JSON.stringify({ session_id: "s", transcript_path: "/no/such/file" })]) {
    const r = spawnSync(process.execPath, [hook], { input, env: { ...process.env, BITLOOPS_DIR: dir, BITLOOPS_INGEST: "http://127.0.0.1:1" } });
    assert.equal(r.status, 0, r.stderr.toString());
  }
});
