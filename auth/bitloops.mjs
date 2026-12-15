#!/usr/bin/env node
// The bitloops CLI: the whole platform for an agent, with no browser. JSON on stdout; on a failure
// {"error", "next"} on stdout and exit 1, where next says what to do now. Plain JavaScript with no dependency, beside
// connect.mjs; the key is saved by the same rules (0600, never overwritten) and never printed.
//   bitloops login --email E [--server U]     password from BITLOOPS_PASSWORD or stdin, never the command line
//   bitloops login --key-file F [--server U]  a key you already have
//   bitloops login --device [--server U]      the person's own session: they approve a code on a signed-in page
//   bitloops approve <code>                   says yes to another machine's code, under the person's session
//   bitloops status [--session S]             this machine's state and the status tool
//   bitloops tools                            the tools this key may call
//   bitloops call <tool> [--json '{...}'] [--session S] [--person]
//   bitloops secret set --ws W --source NAME   a data source's connection, read from stdin only, to that workspace
// --session (or BITLOOPS_SESSION) picks a session; else the login's, kept in ~/.bitloops/session. --person picks the
// session --device gave, kept in ~/.bitloops/person-session: a person's own acts only (mark, flip, confirm, approve).
// @ts-check
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

/** @typedef {{ dir: string, env?: Record<string, string | undefined>, fetch?: typeof fetch, stdin?: () => Promise<string>, hostname?: () => string, say?: (line: string) => void, waitMs?: number }} Deps */

class Fail extends Error {
  /** @param {string} error @param {string} next */
  constructor(error, next) { super(error); this.next = next; }
}
const LOGIN = "run: bitloops login --email <your email> (password in BITLOOPS_PASSWORD or on stdin)";
const DEVICE = "run: bitloops login --device, and ask the person to approve its code";

/** @param {string[]} argv @param {Deps} d @returns {Promise<unknown>} */
export async function run(argv, d) {
  const env = d.env ?? {}, f = d.fetch ?? fetch;
  const { values: o, positionals: [cmd, arg] } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: {
    server: { type: "string" }, email: { type: "string" }, "key-file": { type: "string" }, json: { type: "string" }, session: { type: "string" }, device: { type: "boolean" }, person: { type: "boolean" }, ws: { type: "string" }, source: { type: "string" } } });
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
  // bitloops login: the password check of the browser's sign-in, answered as JSON with this machine's key and a cli
  // session, the one kind of session that skips the chat lock (loops-sys 21997, b-access #2171)
  const login = async () => {
    if (!o.email) throw new Fail("no --email", LOGIN);
    const password = env.BITLOOPS_PASSWORD ?? (d.stdin ? (await d.stdin()).replace(/\r?\n$/, "") : "");
    if (!password) throw new Fail("no password", "set BITLOOPS_PASSWORD or pipe the password on stdin");
    // one name per install, kept in config.json, as connect.mjs does: a key is one per person and machine name
    const machine = typeof cfg.machine === "string" && cfg.machine ? cfg.machine : `${(d.hostname ?? hostname)().slice(0, 50)}-${randomBytes(3).toString("hex")}`;
    const r = await send("/signin/cli", { "content-type": "application/x-www-form-urlencoded" }, new URLSearchParams({ email: o.email, password, machine }).toString());
    const a = await r.json().catch(() => ({}));
    if (r.status === 429) throw new Fail("too many sign-in tries", "wait an hour, then run it again");
    if (!r.ok || typeof a.key !== "string" || typeof a.session !== "string")
      throw new Fail(a.error ?? `sign-in answered ${r.status}`, r.status === 401 ? "check the email and password; bitloops is invite-only, so a new person needs an invite" : "try again in a minute");
    return { key: a.key, session: a.session, machine };
  };
  // bitloops login --device (L-T7a, loops-sys 27532): the person approves the code on /signin/approve, signed in within
  // 15 minutes; the poll gives the key and the person's own cli session (8 hours, not refreshed)
  const device = async () => {
    const post = async (/** @type {string} */ path, /** @type {object} */ body) => {
      const r = await send(path, { "content-type": "application/json" }, JSON.stringify(body));
      const a = await r.json().catch(() => ({}));
      if (r.status === 429) throw new Fail("too many sign-in tries", "wait an hour, then run it again");
      if (!r.ok) throw new Fail(a.error ?? `sign-in answered ${r.status}`, a.next ?? "try again in a minute");
      return a;
    };
    const machine = typeof cfg.machine === "string" && cfg.machine ? cfg.machine : `${(d.hostname ?? hostname)().slice(0, 50)}-${randomBytes(3).toString("hex")}`;
    const p = await post("/signin/cli/device", { machine });
    if (typeof p.code !== "string" || typeof p.secret !== "string" || typeof p.link !== "string") throw new Fail("the server gave no code", "try again in a minute");
    // the one line the agent shows the person, before the wait; the final answer is still one JSON object on stdout
    (d.say ?? ((l) => console.error(l)))(JSON.stringify({ link: p.link, code: p.code, next: "Ask the person to open the link, sign in if asked, type the code and approve it. It is good for 10 minutes." }));
    for (;;) {
      await new Promise((ok) => setTimeout(ok, d.waitMs ?? 2000)); // the pairing poll: at most every 2 s
      const a = await post("/signin/pairing/poll", { code: p.code, secret: p.secret });
      if (typeof a.key === "string" && typeof a.session === "string") return { key: a.key, session: a.session, machine };
      if (a.state === "refused") throw new Fail("the person said no", "nothing was saved; ask them, then run bitloops login --device again");
      if (a.state !== "waiting") throw new Fail("the code has ended", "run bitloops login --device again; a code is good for 10 minutes, once");
    }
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
  const sessionOf = () => (o.person ? read("person-session") : o.session ?? env.BITLOOPS_SESSION ?? read("session"));
  const call = async (/** @type {string} */ name, /** @type {Record<string, unknown>} */ args) => {
    const session = sessionOf();
    const res = await rpc("tools/call", { name, arguments: { ...(session && { session }), ...args } });
    const said = (res?.content ?? []).map((/** @type {{ text?: string }} */ c) => c.text ?? "").join("\n");
    if (res?.isError) throw new Fail(said || "the tool refused", "read the error: it says what to do");
    // a status names the session the next calls use
    const ses = name === "status" && /\bses_[A-Za-z0-9]{32}\b/.exec(said)?.[0];
    if (ses && !o.person) writeFileSync(join(d.dir, "session"), ses + "\n", { mode: 0o600 });
    try { return JSON.parse(said); } catch { return res; }
  };

  if (cmd === "login" && o.device) {
    const got = await device();
    mkdirSync(d.dir, { recursive: true, mode: 0o700 });
    // the server keeps one key per person and machine name: this one stands now, so it replaces a key file that differs
    const replaced = read("key") !== "" && read("key") !== got.key;
    writeFileSync(join(d.dir, "key"), got.key, { mode: 0o600 });
    writeFileSync(join(d.dir, "person-session"), got.session + "\n", { mode: 0o600 });
    writeFileSync(join(d.dir, "config.json"), JSON.stringify({ ...cfg, ingest: `${at.origin}/ingest`, machine: got.machine }) + "\n", { mode: 0o600 });
    return { logged_in: true, server: at.origin, key_file: join(d.dir, "key"), person_session: got.session, ...(replaced && { key_replaced: true }),
      next: "use --person on a person's own acts (bitloops call <tool> --person); it lasts 8 hours, then run --device again" };
  }
  if (cmd === "login") {
    if (existsSync(join(d.dir, "key"))) throw new Fail(`${join(d.dir, "key")} is already there`, "move it away first to log in again");
    if (o["key-file"]) {
      const key = readFileSync(o["key-file"], "utf8").trim();
      await rpc("tools/list", {}, key); // known to the server before anything is saved, or the 401's next is said
      mkdirSync(d.dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(d.dir, "key"), key, { mode: 0o600, flag: "wx" });
      writeFileSync(join(d.dir, "config.json"), JSON.stringify({ ...cfg, ingest: `${at.origin}/ingest` }) + "\n", { mode: 0o600 });
      return { logged_in: true, server: at.origin, key_file: join(d.dir, "key") };
    }
    const got = await login();
    mkdirSync(d.dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(d.dir, "key"), got.key, { mode: 0o600, flag: "wx" });
    writeFileSync(join(d.dir, "session"), got.session + "\n", { mode: 0o600 });
    writeFileSync(join(d.dir, "config.json"), JSON.stringify({ ...cfg, ingest: `${at.origin}/ingest`, machine: got.machine }) + "\n", { mode: 0o600 });
    return { logged_in: true, server: at.origin, key_file: join(d.dir, "key"), session: got.session };
  }
  if (cmd === "approve") {
    if (!arg) throw new Fail("no code", "bitloops approve <the code the other machine printed>");
    // the person's own session only (loops-sys 22154; L-T7a: an email-and-password login is never the person)
    o.person = true;
    if (!read("person-session")) throw new Fail("no person's session on this machine", DEVICE);
    return { approved: arg, result: await call("pair_approve", { code: arg }) };
  }
  if (cmd === "status")
    return { server: at.origin, key: existsSync(join(d.dir, "key")), machine: cfg.machine ?? null, status: await call("status", { host: "cli" }) };
  // the login's session goes with the list, so a server that lists per session kind shows a cli login its own tools
  if (cmd === "tools") { const session = o.session ?? env.BITLOOPS_SESSION ?? read("session"); return (await rpc("tools/list", session ? { session } : {}))?.tools ?? []; }
  if (cmd === "call") {
    if (!arg) throw new Fail("no tool name", "bitloops tools lists them; then bitloops call <tool> --json '{...}'");
    let args;
    try { args = JSON.parse(o.json ?? "{}"); } catch { throw new Fail("--json is not JSON", "pass one JSON object, e.g. --json '{\"workspace\":\"ws_1\"}'"); }
    return call(arg, args);
  }
  if (cmd === "secret" && arg === "set") {
    // a connection: stdin only, never argv or an env var; sent once to /mcp/secret under the login's person session, never
    // printed, and no answer of ours repeats it (loops-sys 23043)
    if (!o.ws || !o.source) throw new Fail("no --ws or --source", "bitloops secret set --ws <workspace> --source <name>, with the connection on stdin");
    const session = o.session ?? env.BITLOOPS_SESSION ?? read("session"), key = read("key");
    if (!key || !session) throw new Fail("no login session on this machine", LOGIN);
    const connection = d.stdin ? (await d.stdin()).replace(/\r?\n$/, "") : "";
    if (!connection) throw new Fail("no connection on stdin", "pipe the connection in: bitloops secret set ... < file");
    if (Buffer.byteLength(connection) > 16 * 1024) throw new Fail("the connection is over 16 KB", "send only the connection itself");
    // the router's /mcp/secret (b-stores2 #2285): the session in its own header, the answer {saved} or {saved: false, next}
    const r = await send("/mcp/secret", { "content-type": "application/json", authorization: `Bearer ${key}`, "x-bitloops-session": session },
      JSON.stringify({ ws: o.ws, name: o.source, connection }));
    const a = await r.json().catch(() => ({}));
    if (r.ok && a.saved === true) return { saved: true, ws: o.ws, source: o.source };
    if (r.status === 401 && !a.next) throw new Fail("the server does not know this key or session", LOGIN);
    throw new Fail(`not saved (${r.status})`, a.next ?? "try again in a minute");
  }
  throw new Fail(`unknown command ${[cmd, arg].filter(Boolean).join(" ") || "(none)"}`, "one of: login, approve, status, tools, call, secret set");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const stdin = async () => { if (process.stdin.isTTY) return ""; let s = ""; for await (const c of process.stdin) s += c; return s; };
  run(process.argv.slice(2), { dir: process.env.BITLOOPS_DIR ?? join(homedir(), ".bitloops"), env: process.env, stdin })
    .then((out) => console.log(JSON.stringify(out, null, 2)), (e) => {
      console.log(JSON.stringify({ error: e.message, next: e.next ?? "the usage is at the top of auth/bitloops.mjs" }, null, 2));
      process.exitCode = 1;
    });
}
