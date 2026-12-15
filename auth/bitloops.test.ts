import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./bitloops.mjs";

const S = "ses_" + "a".repeat(32), OTHER = "ses_" + "b".repeat(32), P = "ses_" + "c".repeat(32);
type Seen = { path: string; headers: Headers; body: string };
// the server's side, made up: /signin/cli (b-access #2171) and the MCP endpoint
function fake(seen: Seen[]) {
  return (async (u: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(u)).pathname, headers = new Headers(init?.headers), body = String(init?.body ?? "");
    seen.push({ path, headers, body });
    if (path === "/signin/cli") {
      const f = new URLSearchParams(body);
      return f.get("password") === "pw" && /-[0-9a-f]{6}$/.test(f.get("machine") ?? "")
        ? Response.json({ key: "made-up-key", session: S, next: "call /mcp" })
        : Response.json({ error: "That email and password do not match." }, { status: 401 });
    }
    // the device login (L-T7a): a code, then the pairing poll answers waiting until the person approves
    if (path === "/signin/cli/device") return /-[0-9a-f]{6}$/.test(JSON.parse(body).machine ?? "") ? Response.json({ link: "https://bitloops.test/signin/approve", code: "ABCD2345", secret: "made-up-secret", next: "approve" }) : Response.json({ error: "no machine" }, { status: 400 });
    if (path === "/signin/pairing/poll") {
      const b = JSON.parse(body), n = seen.filter((s) => s.path === path).length;
      if (b.secret !== "made-up-secret") return Response.json({ state: "gone" });
      return b.code === "ABCD2345" && n >= 2 ? Response.json({ key: "made-up-key", session: P }) : Response.json({ state: "waiting" });
    }
    if (path === "/mcp") {
      if (headers.get("authorization") !== "Bearer made-up-key") return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32001, message: "sign in" } }, { status: 401 });
      const rpc = JSON.parse(body), a = rpc.params?.arguments ?? {};
      if (rpc.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: 1, result: { tools: [{ name: "status" }, ...(rpc.params?.session === S ? [{ name: "report" }] : [])] } });
      const name = rpc.params.name;
      // status keeps a session it is given, else starts one; other tools need the login's (cli) session
      const text = name === "status" ? JSON.stringify({ session: a.session ?? OTHER, host: a.host })
        : name === "pair_approve" ? (a.session === P ? JSON.stringify({ approved: a.code }) : "Only the person may approve: bitloops login --device")
        : a.session !== S && a.session !== P ? "Waiting for this session's chat"
        : JSON.stringify({ ok: true, ws: a.ws, as: a.session === P ? "person" : "agent" });
      return Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text }], isError: !text.startsWith("{") } });
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;
}

test("bitloops login gives this machine a key and a cli session; status, call and approve use that session", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "cli-")), ".bitloops"), seen: Seen[] = [];
  const d = { dir, fetch: fake(seen), env: {}, stdin: async () => "pw\n", hostname: () => "box" };
  const out = await run(["login", "--email", "kavana@bitloops.test", "--server", "https://bitloops.test"], d);
  assert.deepEqual(out, { logged_in: true, server: "https://bitloops.test", key_file: join(dir, "key"), session: S });
  assert.equal(readFileSync(join(dir, "key"), "utf8"), "made-up-key");
  for (const f of ["key", "session", "config.json"]) assert.equal(statSync(join(dir, f)).mode & 0o777, 0o600, f);
  assert.ok(!JSON.stringify(out).includes("made-up-key"));
  const { machine } = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  assert.match(machine, /^box-[0-9a-f]{6}$/);
  // the server now comes from config.json; status keeps the login's session rather than starting a chat-locked one
  assert.deepEqual(await run(["status"], d), { server: "https://bitloops.test", key: true, machine, status: { session: S, host: "cli" } });
  assert.deepEqual(await run(["call", "report", "--json", '{"ws":"ws_1"}'], d), { ok: true, ws: "ws_1", as: "agent" });
  // an email-and-password login is never the person (L-T7a): approve needs the --device session
  await assert.rejects(run(["approve", "ZYXWVUTS"], d), (e: Error & { next: string }) => /no person's session/.test(e.message) && /--device/.test(e.next));
  assert.deepEqual(await run(["tools"], d), [{ name: "status" }, { name: "report" }]);
  assert.ok(seen.filter((s) => s.body.includes("pw")).every((s) => s.path === "/signin/cli"), "the password goes to sign-in only");
  await assert.rejects(run(["login", "--email", "kavana@bitloops.test"], d), /already there/);
});

test("failures say what to do next: wrong password, unknown key, no login session, http, bad --json", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "cli-")), ".bitloops"), d = { dir, fetch: fake([]), env: { BITLOOPS_SERVER: "https://bitloops.test" } };
  await assert.rejects(run(["login", "--email", "a@b.test"], { ...d, env: { ...d.env, BITLOOPS_PASSWORD: "no" } }), (e: Error & { next: string }) => /do not match/.test(e.message) && /invite/.test(e.next));
  await assert.rejects(run(["tools"], d), (e: Error & { next: string }) => /no key/.test(e.message) && /login/.test(e.next));
  const kf = join(mkdtempSync(join(tmpdir(), "cli-")), "k");
  writeFileSync(kf, "other-key\n");
  await assert.rejects(run(["login", "--key-file", kf], d), (e: Error & { next: string }) => /does not know this key/.test(e.message) && /login/.test(e.next));
  // a key with no login session: approve is refused here, and tools wait on the chat lock
  const d2 = { ...d, dir: join(mkdtempSync(join(tmpdir(), "cli-")), ".bitloops") };
  writeFileSync(kf, "made-up-key\n");
  assert.equal((await run(["login", "--key-file", kf], d2) as { logged_in: boolean }).logged_in, true);
  await assert.rejects(run(["approve", "ZYXWVUTS"], d2), (e: Error & { next: string }) => /no person's session/.test(e.message) && /--device/.test(e.next));
  await assert.rejects(run(["call", "report"], d2), /Waiting for this session's chat/);
  const none = (async () => { throw new Error("fetched"); }) as typeof fetch;
  for (const argv of [["login", "--email", "a@b.test"], ["status"], ["call", "report"]])
    await assert.rejects(run([...argv, "--server", "http://bitloops.test"], { ...d2, fetch: none, env: { BITLOOPS_PASSWORD: "pw" } }), /https/, "refused before any fetch");
  await assert.rejects(run(["call", "report", "--json", "{nope"], d2), (e: Error & { next: string }) => /not JSON/.test(e.message));
});

test("secret set sends stdin's connection to /mcp/secret once, under the login's session, and never prints it", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "cli-")), ".bitloops"), seen: Seen[] = [];
  const conn = "postgres://made-up:MARKER-x9@db.test/app";
  const srv = (async (u: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(u)).pathname, body = String(init?.body ?? "");
    seen.push({ path, headers: new Headers(init?.headers), body });
    if (path !== "/mcp/secret") return fake([])(u, init);
    const b = JSON.parse(body), h = new Headers(init?.headers);
    if (h.get("x-bitloops-session") !== S) return Response.json({ saved: false, next: "run bitloops login" }, { status: 401 });
    return b.ws === "ws_bad" ? Response.json({ saved: false, next: "ask an admin of that org" }, { status: 403 }) : Response.json({ saved: true });
  }) as typeof fetch;
  const d = { dir, fetch: srv, env: { BITLOOPS_SERVER: "https://bitloops.test" }, stdin: async () => "pw\n", hostname: () => "box" };
  await run(["login", "--email", "a@b.test"], d);
  const withConn = { ...d, stdin: async () => conn + "\n" };
  const out = await run(["secret", "set", "--ws", "ws_1", "--source", "app"], withConn);
  assert.deepEqual(out, { saved: true, ws: "ws_1", source: "app" });
  const sent = seen.filter((s) => s.body.includes("MARKER-x9"));
  assert.deepEqual(sent.map((s) => s.path), ["/mcp/secret"]);
  assert.deepEqual(JSON.parse(sent[0]!.body), { ws: "ws_1", name: "app", connection: conn });
  assert.equal(sent[0]!.headers.get("authorization"), "Bearer made-up-key");
  await assert.rejects(run(["secret", "set", "--ws", "ws_bad", "--source", "app"], withConn), (e: Error & { next: string }) => /not saved \(403\)/.test(e.message) && !e.message.includes("MARKER") && e.next === "ask an admin of that org");
  // refused before any request: no stdin, over 16 KB, no --source
  const before = seen.length;
  await assert.rejects(run(["secret", "set", "--ws", "ws_1", "--source", "app"], { ...d, stdin: async () => "" }), /no connection on stdin/);
  await assert.rejects(run(["secret", "set", "--ws", "ws_1", "--source", "app"], { ...d, stdin: async () => "x".repeat(16 * 1024 + 1) }), /over 16 KB/);
  await assert.rejects(run(["secret", "set", "--ws", "ws_1"], withConn), /--source/);
  assert.equal(seen.length, before);
});

test("login --device: shows the link and code, polls until the person approves, keeps the person's session apart; approve and --person use it", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "cli-")), ".bitloops"), seen: Seen[] = [], said: string[] = [];
  const d = { dir, fetch: fake(seen), env: { BITLOOPS_SERVER: "https://bitloops.test" }, stdin: async () => "pw\n", hostname: () => "box", say: (l: string) => void said.push(l), waitMs: 1 };
  await run(["login", "--email", "a@b.test"], d); // the agent's own login first: its session stays the agent's
  const out = await run(["login", "--device"], d) as Record<string, unknown>;
  assert.deepEqual([out.logged_in, out.person_session, out.key_replaced], [true, P, undefined]);
  assert.deepEqual(JSON.parse(said[0]!), { link: "https://bitloops.test/signin/approve", code: "ABCD2345", next: JSON.parse(said[0]!).next });
  assert.deepEqual(seen.filter((s) => s.path.startsWith("/signin/")).map((s) => s.path), ["/signin/cli", "/signin/cli/device", "/signin/pairing/poll", "/signin/pairing/poll"]);
  assert.ok(!said.join().includes("made-up-secret") && !JSON.stringify(out).includes("made-up-key"), "the poll's secret and the key are never shown");
  assert.equal(readFileSync(join(dir, "person-session"), "utf8").trim(), P);
  assert.equal(statSync(join(dir, "person-session")).mode & 0o777, 0o600);
  assert.equal(readFileSync(join(dir, "session"), "utf8").trim(), S, "the agent's session is kept as it was");
  assert.deepEqual(await run(["call", "report", "--json", '{"ws":"ws_1"}'], d), { ok: true, ws: "ws_1", as: "agent" });
  assert.deepEqual(await run(["call", "report", "--person", "--json", '{"ws":"ws_1"}'], d), { ok: true, ws: "ws_1", as: "person" });
  assert.deepEqual(await run(["approve", "ZYXWVUTS"], d), { approved: "ZYXWVUTS", result: { approved: "ZYXWVUTS" } });
  // refused or ended: nothing saved, and next says what to do
  const d2 = { ...d, dir: join(mkdtempSync(join(tmpdir(), "cli-")), ".bitloops") };
  for (const [state, want] of [["refused", /said no/], ["gone", /has ended/]] as const) {
    const f = (async (u: string | URL | Request, init?: RequestInit) => new URL(String(u)).pathname === "/signin/pairing/poll" ? Response.json({ state }) : fake([])(u, init)) as typeof fetch;
    await assert.rejects(run(["login", "--device"], { ...d2, fetch: f }), (e: Error & { next: string }) => want.test(e.message) && /--device/.test(e.next));
  }
  assert.throws(() => statSync(join(d2.dir, "key")));
});
