import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile, appendFile, readFile, mkdir, symlink } from "node:fs/promises";
import { execFile, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bitAuth, run, type Config } from "./hook.ts";

type Piece = { chat_id: string; offset: number; end: number; cut_at: string; sessions: string[]; piece: string; protocol: string };

// A stub ingest: keeps each (chat id, offset) once; can be down, can answer a word, can ask for renewal.
async function ingest() {
  const pieces = new Map<string, Piece>();
  const st = { down: false, answer: "ok", renew: false, renewed: 0, noOrg: new Set<string>() };
  const srv = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    if (st.down) { res.writeHead(503).end(); return; }
    if (req.url !== "/key/renew" && req.url !== "/ingest/chat") { res.writeHead(403).end(); return; } // as ingest: renewal at the origin only
    if (req.url === "/key/renew") { st.renewed++; res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ key: "bl_test_2123456789abcdef_Nn2-_yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy" })); return; }
    const p = JSON.parse(raw) as Piece;
    // core draft 33: the latest session has no org yet: nothing is stored, 202
    if (st.noOrg.has(p.sessions.at(-1)!)) { res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify({ answer: "ok", written: false })); return; }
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
  const c: Config = { dir, ingestUrl: `${g.url}/ingest` }; // as connect.mjs saves it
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
  await writeFile(s.tp, line({ text: "hello" }) + line({ name: "mcp__bitloops__status", result: "session ses_4f7Kq9TzW2mB8xNc3RhP" }));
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
  assert.deepEqual(ps[0]!.sessions, ["ses_4f7Kq9TzW2mB8xNc3RhP"]);
  assert.ok(!ps[0]!.chat_id.includes("host-session"), "the host's session id never leaves the machine");
});

test("ingest down: the piece waits and is resent with the same offset and cut time; lands once", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ name: "mcp__bitloops__status", result: "ses_4f7Kq9TzW2mB8xNc3RhP" }));
  s.g.st.down = true;
  const r = await run(s.input, s.c);
  assert.equal(r.sent, 0);
  assert.match(r.note!, /503/);
  await appendFile(s.tp, line({ text: "more" }));
  s.g.st.down = false;
  assert.equal((await run(s.input, s.c)).sent, 2, "the waiting piece, then the new one");
  const ps = [...s.g.pieces.values()];
  assert.ok(gapFree(ps));
  assert.equal(ps[0]!.end, Buffer.byteLength(line({ name: "mcp__bitloops__status", result: "ses_4f7Kq9TzW2mB8xNc3RhP" })), "the waiting piece kept its bounds");
});

test("secrets are scrubbed on this machine; offsets count the original bytes", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  const text = line({ name: "mcp__bitloops__status", result: "ses_4f7Kq9TzW2mB8xNc3RhP", cmd: "psql postgres://app:hunter2pass@db/x" });
  await writeFile(s.tp, text);
  await run(s.input, s.c);
  const [p] = [...s.g.pieces.values()];
  assert.ok(!p!.piece.includes("hunter2pass"));
  assert.equal(p!.end, Buffer.byteLength(text));
});

test("a second run of the same chat waits for the first", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ name: "mcp__bitloops__status", result: "ses_4f7Kq9TzW2mB8xNc3RhP" }));
  const [a, b] = await Promise.all([run(s.input, s.c), run(s.input, s.c)]);
  assert.equal(a.sent + b.sent, 1);
  assert.equal(s.g.pieces.size, 1);
});

test("renewal swaps the key file; too_old stops sending", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ name: "mcp__bitloops__status", result: "ses_4f7Kq9TzW2mB8xNc3RhP" }));
  s.g.st.renew = true;
  await run(s.input, s.c);
  assert.equal((await readFile(join(s.dir, "key"), "utf8")).trim(), "bl_test_2123456789abcdef_Nn2-_yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy");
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

// As the host runs it, through a link to the copy (a plugin folder or a home behind a link): the hook must still run.
const asHost = (hook: string, input: object, env: Record<string, string>) => new Promise<string>((ok) => {
  const p = execFile(process.execPath, [hook], { env: { ...process.env, ...env } }, (_e, _o, err) => ok(String(err)));
  p.stdin!.end(JSON.stringify(input));
});

test("as the host runs it, through a link: the hook runs, and a refusal from ingest or an empty key is said", async (t) => {
  const { g, dir, tp, input } = await setup();
  t.after(g.stop);
  const link = join(await mkdtemp(join(tmpdir(), "hook-link-")), "copy");
  await symlink(fileURLToPath(new URL("..", import.meta.url)), link);
  const hook = join(link, "hook", "hook.ts"), env = { BITLOOPS_DIR: dir, BITLOOPS_INGEST: `${g.url}/ingest` };
  await writeFile(tp, line({ name: "mcp__bitloops__status", text: "status ses_ab12cd34ef56gh78ij" }));
  g.st.down = true; // 503, as a refused key's 401 is: said on the turn, and the piece waits
  assert.match(await asHost(hook, input, env), /^bitloops: ingest answered 503; the piece waits/m);
  g.st.down = false;
  assert.equal(await asHost(hook, input, env), "");
  assert.equal(g.pieces.size, 1, "the piece landed once ingest was back");
  await writeFile(join(dir, "key"), "\n");
  assert.match(await asHost(hook, input, env), /key is empty; move it away and run auth\/connect\.mjs again/);
});

test("the host's raw session id never leaves the machine; the chat id goes in its place", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ name: "mcp__bitloops__status", sessionId: s.input.session_id, cwd: `/tmp/${s.input.session_id}.jsonl`, text: "ses_4f7Kq9TzW2mB8xNc3RhP" }));
  await run(s.input, s.c);
  const [p] = [...s.g.pieces.values()];
  assert.ok(!p!.piece.includes(s.input.session_id));
  assert.ok(p!.piece.includes(p!.chat_id));
});

test("a session id with no bitloops call in the same line does not make a chat a bitloops chat (a pasted log)", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ type: "user", text: "the log says ses_4f7Kq9TzW2mB8xNc3RhP failed" }) + line({ name: "Read", result: "router: ses_4f7Kq9TzW2mB8xNc3RhP" }));
  assert.equal((await run(s.input, s.c)).note, "not a bitloops chat");
  assert.equal(s.g.pieces.size, 0);
  // a bitloops call naming the session, as Claude Code writes it (a plugin's server too): now the whole chat goes, from 0
  await appendFile(s.tp, line({ type: "tool_use", name: "mcp__plugin_bitloops_bitloops__step_close", input: { session: "ses_4f7Kq9TzW2mB8xNc3RhP" } }));
  assert.equal((await run(s.input, s.c)).sent, 1);
  assert.equal([...s.g.pieces.values()][0]!.offset, 0);
});

test("a Codex rollout still counts on the session id alone (its call shape is not pinned yet)", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  const tp = join(s.dir, "rollout-2026-12-09T20-00-00-abc.jsonl");
  await writeFile(tp, line({ result: "ses_4f7Kq9TzW2mB8xNc3RhP" }));
  assert.equal((await run({ ...s.input, transcript_path: tp }, s.c)).sent, 1);
});

test("a word like ses_configuration is not a session id: the chat is not sent", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ text: "see ses_configuration and ses_client" }));
  assert.equal((await run(s.input, s.c)).note, "not a bitloops chat");
});

test("a line longer than a piece goes as a counted placeholder; later lines still go; offsets gap-free", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  const long = line({ text: "x".repeat(300) });
  await writeFile(s.tp, line({ name: "mcp__bitloops__status", t: "ses_4f7Kq9TzW2mB8xNc3RhP" }) + long + line({ t: "after" }));
  const r = await run(s.input, { ...s.c, pieceBytes: 128 });
  assert.equal(r.skipped, 1);
  const ps = [...s.g.pieces.values()];
  assert.ok(gapFree(ps));
  assert.ok(ps.some((p) => p.piece.includes("line skipped")) && ps.some((p) => p.piece.includes("after")));
});

test("every upload carries the hook and scrub versions; a renewed key is used at once; a shrunk transcript is a note", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  const auth: string[] = [];
  const f: typeof fetch = (u, init) => { auth.push(String((init?.headers as Record<string, string>)?.authorization)); return fetch(u, init); };
  s.g.st.renew = true;
  await writeFile(s.tp, line({ name: "mcp__bitloops__status", t: "ses_4f7Kq9TzW2mB8xNc3RhP" }));
  await run(s.input, { ...s.c, fetch: f });
  s.g.st.renew = false;
  await appendFile(s.tp, line({ t: "two" }));
  await run(s.input, { ...s.c, fetch: f });
  const ps = [...s.g.pieces.values()] as (Piece & { version?: string; scrub?: string })[];
  assert.ok(ps.every((p) => p.version && p.scrub === "11"));
  assert.equal(auth.at(-1), "Bearer bl_test_2123456789abcdef_Nn2-_yyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyyy");
  await writeFile(s.tp, "");
  assert.match((await run(s.input, s.c)).note ?? "", /shorter/);
});

test("every piece carries the session ids the chat has shown so far, the latest last", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  const A = "ses_4f7Kq9TzW2mB8xNc3RhP", B = "ses_9zZ8yY7xX6wW5vV4uU3t";
  await writeFile(s.tp, line({ name: "mcp__bitloops__status", t: A }) + line({ t: B }));
  await run(s.input, s.c);
  await appendFile(s.tp, line({ t: "no id in this turn" }));
  await run(s.input, s.c);
  await appendFile(s.tp, line({ t: A }));
  await run(s.input, s.c);
  const ps = [...s.g.pieces.values()].sort((a, b) => a.offset - b.offset);
  assert.deepEqual(ps.map((p) => p.sessions), [[A, B], [A, B], [B, A]]);
});

test("a long chat before the first session id: every piece carries the ids the whole transcript shows so far", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  const A = "ses_4f7Kq9TzW2mB8xNc3RhP";
  await writeFile(s.tp, line({ t: "x".repeat(200) }) + line({ t: "y".repeat(200) }) + line({ name: "mcp__bitloops__status", t: A }));
  await run(s.input, { ...s.c, pieceBytes: 256 });
  const ps = [...s.g.pieces.values()].sort((a, b) => a.offset - b.offset);
  assert.ok(ps.length >= 2);
  assert.ok(ps.every((p) => p.sessions.includes(A)), "the first piece, before the id, carries it too");
});

test("a 202 keeps the cursor: the piece waits under A, then lands once B appears, with both ids", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  const A = "ses_4f7Kq9TzW2mB8xNc3RhP", B = "ses_9zZ8yY7xX6wW5vV4uU3t";
  s.g.st.noOrg.add(A);
  await writeFile(s.tp, line({ name: "mcp__bitloops__status", t: A }));
  const r = await run(s.input, s.c);
  assert.equal(r.sent, 0);
  assert.match(r.note ?? "", /202/);
  assert.equal(s.g.pieces.size, 0);
  await appendFile(s.tp, line({ t: B }));
  await run(s.input, s.c);
  const ps = [...s.g.pieces.values()].sort((a, b) => a.offset - b.offset);
  assert.deepEqual(ps.map((p) => p.sessions), [[A, B], [A, B]], "the held piece, from offset 0, then the next, both under B");
  assert.equal(ps[0]!.offset, 0);
  assert.ok(gapFree(ps));
});

test("the bitloops-next profile (S4-L-T15): a `bit` server's call counts; the bearer comes from bit auth header and is never renewed by the hook; no bit yet: the key file", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  const sent: string[] = [];
  const f = ((u: string | URL | Request, init?: RequestInit) => { sent.push(new Headers(init?.headers).get("authorization") ?? ""); return fetch(u, init); }) as typeof fetch;
  s.g.st.renew = true;
  const bit = bitAuth(s.dir, async (cmd, args) => { assert.deepEqual([cmd, args], ["bit", ["auth", "header"]]); return JSON.stringify({ Authorization: "Bearer bit_made_up_token" }); });
  await writeFile(s.tp, line({ name: "mcp__plugin_bitloops-next_bit__loops_judges_run", input: { session: "ses_4f7Kq9TzW2mB8xNc3RhP" } }));
  assert.equal((await run(s.input, { ...s.c, fetch: f, auth: bit })).sent, 1);
  assert.deepEqual([sent, s.g.st.renewed], [["Bearer bit_made_up_token"], 0]);
  // the default profile (no auth): another server named bit is not ours, so its chat is never sent (read-m on #53)
  const other = { ...s.input, session_id: "host-session-other", transcript_path: join(s.dir, "other.jsonl") };
  await writeFile(other.transcript_path, line({ name: "mcp__bit__some_tool", input: { session: "ses_4f7Kq9TzW2mB8xNc3RhP" } }));
  assert.deepEqual(await run(other, s.c), { sent: 0, note: "not a bitloops chat" });
  // the stub: no `bit` on the machine reads today's key file; another failure, or no bearer, says to run bit login
  const enoent = Object.assign(new Error("spawn bit ENOENT"), { code: "ENOENT" });
  assert.equal(await bitAuth(s.dir, async () => { throw enoent; })(), "bl_test_k1_secret");
  await assert.rejects(bitAuth(s.dir, async () => { throw Object.assign(new Error("exit 1"), { code: 1 }); })(), /run bit login/);
  await assert.rejects(bitAuth(s.dir, async () => "{}")(), /no bearer token; run bit login/);
});

test("AD-41: a chs_ chat handle marks a bitloops chat as a ses_ one does, and goes in sessions", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ name: "mcp__bitloops__status", result: "session chs_7Hq2Lm9Xc4Vb8Nz1Kd6Pw3Rt5Ys0Ga2E" }));
  assert.equal((await run(s.input, s.c)).sent, 1);
  assert.deepEqual([...s.g.pieces.values()][0]!.sessions, ["chs_7Hq2Lm9Xc4Vb8Nz1Kd6Pw3Rt5Ys0Ga2E"]);
});

test("AD-41: a chs_ handle with no digit marks a bitloops chat too (read-l on bitloops 2587)", async (t) => {
  const s = await setup();
  t.after(s.g.stop);
  await writeFile(s.tp, line({ name: "mcp__bitloops__status", result: "session chs_AbCdEfGhIjKlMnOpQrStUvWxYzAbCdEf" }));
  assert.equal((await run(s.input, s.c)).sent, 1);
});
