// The first key on a machine: `node connect.mjs https://<server>`. It prints a link and a code, waits for the
// person's yes in the browser, then saves the key to ~/.bitloops/key and the hook's address to ~/.bitloops/config.json.
// The key is never printed. Plain JavaScript with no dependency: the Start page serves this one file as it is, and the skill
// file holds its SHA-256, so any change here changes the hash there.
// @ts-check
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** @typedef {{ dir: string, fetch?: typeof fetch, waitMs?: number, say?: (line: string) => void, hostname?: () => string }} Deps */

/** @param {string} server @param {Deps} d @returns {Promise<void>} */
export async function connect(server, d) {
  const say = d.say ?? console.log, key = join(d.dir, "key");
  const at = new URL(server);
  if (at.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(at.hostname)) throw new Error("the server's address must start with https://");
  if (existsSync(key)) throw new Error(`${key} is already there; to connect again, move it away first`);
  /** @param {string} path @param {object} body @returns {Promise<Record<string, string>>} */
  const post = async (path, body) => {
    const r = await (d.fetch ?? fetch)(at.origin + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) })
      .catch((e) => { throw Object.assign(new Error(`could not reach the server (${e.name})`), { retry: true }); });
    const a = await r.json().catch(() => ({}));
    // a 5xx is ours, not the person's: worth asking again
    if (!r.ok) throw Object.assign(new Error(a.error ?? `the server answered ${r.status}`), { retry: r.status >= 500 });
    return a;
  };
  // One name per install, kept in config.json: a key is one per person and machine name, so two machines that share a
  // hostname would end each other's key. Connecting again here keeps the name, and so replaces this machine's own key.
  const cfg = join(d.dir, "config.json");
  /** @type {{ machine?: unknown }} */
  const was = existsSync(cfg) ? (() => { try { return JSON.parse(readFileSync(cfg, "utf8")); } catch { return {}; } })() : {};
  const machine = typeof was.machine === "string" && was.machine ? was.machine : `${(d.hostname ?? hostname)().slice(0, 50)}-${randomBytes(3).toString("hex")}`;
  const p = await post("/signin/pairing", { host: "coding-agent", machine });
  say(`Open ${p.link}\nSign in, type this code, and say yes: ${p.code}\nWaiting...`);
  for (let failed = 0; ; ) {
    await new Promise((r) => setTimeout(r, d.waitMs ?? 3000));
    let a;
    try {
      a = await post("/signin/pairing/poll", { code: p.code, secret: p.secret });
      failed = 0;
    } catch (e) {
      // the network, a timeout or a 5xx: the code is kept on the server, so ask again (a restart, a blip), about five minutes at most
      if (!(/** @type {{ retry?: boolean }} */ (e).retry) || ++failed >= 100) throw e;
      if (failed === 1) say("The server did not answer; still waiting...");
      continue;
    }
    if (a.key) {
      mkdirSync(d.dir, { recursive: true, mode: 0o700 });
      writeFileSync(key, a.key, { mode: 0o600, flag: "wx" });
      writeFileSync(cfg, JSON.stringify({ ingest: `${at.origin}/ingest`, machine }) + "\n", { mode: 0o600 });
      return say(`Connected. The key is saved in ${key}.`);
    }
    if (a.state !== "waiting") throw new Error(a.state === "refused" ? "you said no in the browser; nothing was saved" : "the code has ended; run this again");
  }
}

// the real path: import.meta.url is one, and a temporary folder is often behind a link (macOS)
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  connect(process.argv[2] ?? "", { dir: process.env.BITLOOPS_DIR ?? join(homedir(), ".bitloops") })
    .catch((e) => { console.error(e.message === "Invalid URL" ? "usage: node connect.mjs https://<server>" : e.message); process.exitCode = 1; });
