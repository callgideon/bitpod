import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "./bitloops.mjs";

const S = "ses_" + "a".repeat(32);
// the server's side, made up: password sign-in, the approve page, the pairing and the MCP endpoint
function fake(seen: { path: string; headers: Headers; body: string }[]) {
  let approved = false;
  return (async (u: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(u)).pathname, headers = new Headers(init?.headers), body = String(init?.body ?? "");
    seen.push({ path, headers, body });
    const form = new URLSearchParams(body);
    if (path === "/signin/password")
      return headers.get("origin") === "https://bitloops.test" && form.get("password") === "pw"
        ? new Response(null, { status: 303, headers: { location: "/", "set-cookie": "bl_s=c00kie; Path=/; HttpOnly" } })
        : new Response("<p>That email and password do not match.</p>", { status: 401 });
    if (path === "/signin/approve") {
      approved = headers.get("cookie") === "bl_s=c00kie" && form.get("code") === "ABCDEFGH" && form.get("answer") === "yes" && !!form.get("request_id");
      return new Response(approved ? "<p>Approved. Your machine now has its own key.</p>" : "<p>Step 1 of 2</p>");
    }
    if (path === "/signin/pairing") return JSON.parse(body).host !== "cli" ? new Response(null, { status: 400 }) : Response.json({ link: "https://bitloops.test/signin/approve", code: "ABCDEFGH", secret: "s" });
    if (path === "/signin/pairing/poll") return Response.json(approved ? { key: "made-up-key" } : { state: "waiting" });
    if (path === "/mcp") {
      if (headers.get("authorization") !== "Bearer made-up-key") return Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32001, message: "sign in" } }, { status: 401 });
      const rpc = JSON.parse(body), a = rpc.params?.arguments ?? {};
      if (rpc.method === "tools/list") return Response.json({ jsonrpc: "2.0", id: 1, result: { tools: [{ name: "status" }, { name: "report" }] } });
      const text = rpc.params.name === "pair_approve" ? JSON.stringify({ approved: a.pairing, session: a.session })
        : rpc.params.name === "status" ? JSON.stringify({ session: S, host: a.host })
        : a.session === S ? JSON.stringify({ ok: true, ws: a.ws }) : "No session: call status first; it returns your session id.";
      return Response.json({ jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text }], isError: !text.startsWith("{") } });
    }
    return new Response(null, { status: 404 });
  }) as typeof fetch;
}

test("login by email and password approves its own code with no browser; status keeps the session for the next call", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "cli-")), ".bitloops"), seen: { path: string; headers: Headers; body: string }[] = [];
  const d = { dir, fetch: fake(seen), waitMs: 1, env: {}, stdin: async () => "pw\n" };
  const out = await run(["login", "--email", "kavana@bitloops.test", "--server", "https://bitloops.test"], d);
  assert.deepEqual(out, { logged_in: true, server: "https://bitloops.test", key_file: join(dir, "key") });
  assert.equal(readFileSync(join(dir, "key"), "utf8"), "made-up-key");
  assert.equal(statSync(join(dir, "key")).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify(out).includes("made-up-key"));
  // the server now comes from config.json; status names the session, the next call carries it
  assert.deepEqual(await run(["status"], d), { server: "https://bitloops.test", key: true, machine: JSON.parse(readFileSync(join(dir, "config.json"), "utf8")).machine, status: { session: S, host: "cli" } });
  assert.deepEqual(await run(["call", "report", "--json", '{"ws":"ws_1"}'], d), { ok: true, ws: "ws_1" });
  assert.deepEqual(await run(["tools"], d), [{ name: "status" }, { name: "report" }]);
  // a paired machine approves another's code with its own key, no password
  assert.deepEqual(await run(["approve", "ZYXWVUTS"], d), { approved: "ZYXWVUTS", by: "key", result: { approved: "ZYXWVUTS", session: S } });
  assert.ok(!seen.some((s) => s.path === "/mcp" && s.body.includes("pw")), "the password goes to sign-in only");
});

test("failures say what to do next: wrong password, unknown key, a refused tool, bad --json", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "cli-")), ".bitloops"), d = { dir, fetch: fake([]), waitMs: 1, env: { BITLOOPS_SERVER: "https://bitloops.test" } };
  await assert.rejects(run(["login", "--email", "a@b.test"], { ...d, env: { ...d.env, BITLOOPS_PASSWORD: "no" } }), (e: Error & { next: string }) => /do not match/.test(e.message) && !!e.next);
  await assert.rejects(run(["tools"], d), (e: Error & { next: string }) => /no key/.test(e.message) && /login/.test(e.next));
  const kf = join(mkdtempSync(join(tmpdir(), "cli-")), "k");
  writeFileSync(kf, "other-key\n");
  await assert.rejects(run(["login", "--key-file", kf], d), (e: Error & { next: string }) => /does not know this key/.test(e.message) && /login/.test(e.next));
  const d2 = { ...d, dir: join(mkdtempSync(join(tmpdir(), "cli-")), ".bitloops") };
  writeFileSync(kf, "made-up-key\n");
  assert.equal((await run(["login", "--key-file", kf], d2) as { logged_in: boolean }).logged_in, true);
  await assert.rejects(run(["call", "report"], d2), /call status first/);
  const none = (async () => { throw new Error("fetched"); }) as typeof fetch;
  for (const argv of [["login", "--email", "a@b.test"], ["status"], ["call", "report"]])
    await assert.rejects(run([...argv, "--server", "http://bitloops.test"], { ...d2, fetch: none, env: { BITLOOPS_PASSWORD: "pw" } }), /https/, "refused before any fetch");
  await assert.rejects(run(["call", "report", "--json", "{nope"], d2), (e: Error & { next: string }) => /not JSON/.test(e.message));
});
