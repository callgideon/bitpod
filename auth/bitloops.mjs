#!/usr/bin/env node
// The bitloops CLI: the whole platform for an agent, with no browser. JSON on stdout; on a failure
// {"error", "next"} on stdout and exit 1, where next says what to do now. Plain JavaScript with no dependency, beside
// connect.mjs, which it uses for the pairing itself (so the key is saved by the same rules and never printed).
//   bitloops login --email E [--server U]     password from BITLOOPS_PASSWORD or stdin, never the command line
//   bitloops login --key-file F [--server U]  a key you already have
//   bitloops approve <code> [--email E]       says yes to another machine's code: with this machine's key, else the password
//   bitloops status [--session S]             this machine's state and the status tool
//   bitloops tools                            the tools this key may call
//   bitloops call <tool> [--json '{...}'] [--session S]
// --session (or BITLOOPS_SESSION) reuses a session; else the one the last status returned, kept in ~/.bitloops/session.
// @ts-check
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { connect } from "./connect.mjs";

/** @typedef {{ dir: string, env?: Record<string, string | undefined>, fetch?: typeof fetch, stdin?: () => Promise<string>, waitMs?: number }} Deps */

class Fail extends Error {
  /** @param {string} error @param {string} next */
  constructor(error, next) { super(error); this.next = next; }
}
const LOGIN = "run: bitloops login --email <your email> (password in BITLOOPS_PASSWORD or on stdin)";

/** @param {string[]} argv @param {Deps} d @returns {Promise<unknown>} */
export async function run(argv, d) {
  const env = d.env ?? {}, f = d.fetch ?? fetch;
  const { values: o, positionals: [cmd, arg] } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: {
    server: { type: "string" }, email: { type: "string" }, "key-file": { type: "string" }, json: { type: "string" }, session: { type: "string" } } });
  const read = (/** @type {string} */ n) => { try { return readFileSync(join(d.dir, n), "utf8").trim(); } catch { return ""; } };
  const cfg = (() => { try { return JSON.parse(read("config.json")); } catch { return {}; } })();
  const server = o.server ?? env.BITLOOPS_SERVER ?? (cfg.ingest ? new URL(cfg.ingest).origin : "");
  if (!server) throw new Fail("no server address", "pass --server https://<server> or set BITLOOPS_SERVER");
  const at = new URL(server);
  // the password and the key go to this address: never in clear text (crit-c on #40)
  if (at.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(at.hostname)) throw new Fail("the server's address must start with https://", "pass --server https://<server>");

  /** @param {string} path @param {Record<string, string>} headers @param {string} body */
  const send = (path, headers, body) => f(at.origin + path, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(30_000) })
    .catch((e) => { throw new Fail(`could not reach ${at.origin} (${e.name})`, "check the address and the network, then run it again"); });
  const form = (cookie = "") =>
    ({ "content-type": "application/x-www-form-urlencoded", origin: at.origin, ...(cookie && { cookie }) });

  // email and password -> a browser session's cookie, held in memory only
  const signIn = async () => {
    if (!o.email) throw new Fail("no --email", LOGIN);
    const password = env.BITLOOPS_PASSWORD ?? (d.stdin ? (await d.stdin()).replace(/\r?\n$/, "") : "");
    if (!password) throw new Fail("no password", "set BITLOOPS_PASSWORD or pipe the password on stdin");
    const r = await send("/signin/password", form(), new URLSearchParams({ email: o.email, password, next: "/" }).toString());
    const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    if (r.status === 303 && cookie) return cookie;
    if (r.status === 429) throw new Fail("too many sign-in tries", "wait an hour, then run it again");
    if (r.status === 401) throw new Fail("that email and password do not match", "check both; ask your bitloops contact if the account is new");
    throw new Fail(`sign-in answered ${r.status}`, "try again in a minute");
  };
  const approve = async (/** @type {string} */ cookie, /** @type {string} */ code) => {
    const r = await send("/signin/approve", form(cookie), new URLSearchParams({ request_id: randomUUID(), code, answer: "yes" }).toString());
    const page = await r.text();
    if (r.ok && page.includes("Approved.")) return;
    if (r.status === 429) throw new Fail("too many approve tries", "wait an hour, then run it again");
    throw new Fail(`code ${code} was not approved (${r.status})`, "the code is unknown, used or ended: start a new one");
  };

  // one MCP request with this machine's key
  const rpc = async (/** @type {string} */ method, /** @type {object} */ params, key = read("key")) => {
    if (!key) throw new Fail("no key on this machine", LOGIN);
    const r = await send("/mcp", { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}` },
      JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));
    if (r.status === 401) throw new Fail("the server does not know this key", LOGIN);
    const text = await r.text();
    // a streamed answer: its last data line is the reply
    const body = r.headers.get("content-type")?.includes("event-stream") ? text.split("\n").filter((l) => l.startsWith("data:")).pop()?.slice(5) ?? "" : text;
    let a;
    try { a = JSON.parse(body); } catch { throw new Fail(`the server answered ${r.status} with no JSON`, "try again in a minute"); }
    if (a.error) throw new Fail(a.error.message ?? "error", a.error.message?.startsWith("Slow down") ? "wait as it says, then run it again" : "read the error: it says what to do");
    return a.result;
  };
  const call = async (/** @type {string} */ name, /** @type {Record<string, unknown>} */ args) => {
    const session = o.session ?? env.BITLOOPS_SESSION ?? read("session");
    const res = await rpc("tools/call", { name, arguments: { ...(session && name !== "status" && { session }), ...args } });
    const said = (res?.content ?? []).map((/** @type {{ text?: string }} */ c) => c.text ?? "").join("\n");
    if (res?.isError) throw new Fail(said || "the tool refused", "read the error: it says what to do");
    // a status names the session the next calls use
    const ses = name === "status" && /\bses_[A-Za-z0-9]{32}\b/.exec(said)?.[0];
    if (ses) writeFileSync(join(d.dir, "session"), ses + "\n", { mode: 0o600 });
    try { return JSON.parse(said); } catch { return res; }
  };

  if (cmd === "login") {
    if (o["key-file"]) {
      if (existsSync(join(d.dir, "key"))) throw new Fail(`${join(d.dir, "key")} is already there`, "move it away first to log in again");
      const key = readFileSync(o["key-file"], "utf8").trim();
      await rpc("tools/list", {}, key); // known to the server before anything is saved, or the 401's next is said
      mkdirSync(d.dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(d.dir, "key"), key, { mode: 0o600, flag: "wx" });
      writeFileSync(join(d.dir, "config.json"), JSON.stringify({ ...cfg, ingest: `${at.origin}/ingest` }) + "\n", { mode: 0o600 });
      return { logged_in: true, server: at.origin, key_file: join(d.dir, "key") };
    }
    const cookie = await signIn();
    // connect.mjs pairs as before; its code is approved here, in place of the person's yes in a browser
    /** @type {typeof fetch} */
    const pairing = async (u, init) => {
      // a login's pairing is host cli: the server makes it a cli session only for a password-grant login (loops-sys, 22029)
      const pairStart = String(u).endsWith("/signin/pairing");
      const r = await f(u, pairStart ? { ...init, body: JSON.stringify({ ...JSON.parse(String(init?.body)), host: "cli" }) } : init);
      if (!pairStart || !r.ok) return r;
      const p = await r.json();
      await approve(cookie, p.code);
      return Response.json(p);
    };
    await connect(at.origin, { dir: d.dir, fetch: pairing, say: () => {}, waitMs: d.waitMs ?? 1000 })
      .catch((e) => { throw e instanceof Fail ? e : new Fail(e.message, /already there/.test(e.message) ? "this machine has a key: bitloops status" : "run it again"); });
    return { logged_in: true, server: at.origin, key_file: join(d.dir, "key") };
  }
  if (cmd === "approve") {
    if (!arg) throw new Fail("no code", "bitloops approve <the code the other machine printed> --email <you>");
    // with this machine's key: the pair_approve tool (loops-sys, 22029); the password only where there is no key yet
    if (existsSync(join(d.dir, "key")) && !o.email) return { approved: arg, by: "key", result: await call("pair_approve", { pairing: arg }) };
    await approve(await signIn(), arg);
    return { approved: arg, by: "password" };
  }
  if (cmd === "status")
    return { server: at.origin, key: existsSync(join(d.dir, "key")), machine: cfg.machine ?? null, status: await call("status", { host: "cli" }) };
  if (cmd === "tools") return (await rpc("tools/list", {}))?.tools ?? [];
  if (cmd === "call") {
    if (!arg) throw new Fail("no tool name", "bitloops tools lists them; then bitloops call <tool> --json '{...}'");
    let args;
    try { args = JSON.parse(o.json ?? "{}"); } catch { throw new Fail("--json is not JSON", "pass one JSON object, e.g. --json '{\"workspace\":\"ws_1\"}'"); }
    return call(arg, args);
  }
  throw new Fail(`unknown command ${cmd ?? "(none)"}`, "one of: login, approve, status, tools, call");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const stdin = async () => { if (process.stdin.isTTY) return ""; let s = ""; for await (const c of process.stdin) s += c; return s; };
  run(process.argv.slice(2), { dir: process.env.BITLOOPS_DIR ?? join(homedir(), ".bitloops"), env: process.env, stdin })
    .then((out) => console.log(JSON.stringify(out, null, 2)), (e) => {
      console.log(JSON.stringify({ error: e.message, next: e.next ?? "the usage is at the top of auth/bitloops.mjs" }, null, 2));
      process.exitCode = 1;
    });
}
