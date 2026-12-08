// The first key on a machine: `node auth/connect.ts https://<server>`. It prints a link and a code, waits for the
// person's yes in the browser, then saves the key to ~/.bitloops/key and the hook's address to ~/.bitloops/config.json.
// The key is never printed.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

type Deps = { dir: string; fetch?: typeof fetch; waitMs?: number; say?: (line: string) => void };

export async function connect(server: string, d: Deps): Promise<void> {
  const say = d.say ?? console.log, key = join(d.dir, "key");
  const at = new URL(server);
  if (at.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(at.hostname)) throw new Error("the server's address must start with https://");
  if (existsSync(key)) throw new Error(`${key} is already there; to connect again, move it away first`);
  const post = async (path: string, body: object) => {
    const r = await (d.fetch ?? fetch)(at.origin + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    const a = (await r.json().catch(() => ({}))) as Record<string, string>;
    if (!r.ok) throw new Error(a.error ?? `the server answered ${r.status}`);
    return a;
  };
  const p = await post("/signin/pairing", { host: "claude-code", machine: hostname() });
  say(`Open ${p.link}\nSign in, type this code, and say yes: ${p.code}\nWaiting...`);
  for (;;) {
    await new Promise((r) => setTimeout(r, d.waitMs ?? 3000));
    const a = await post("/signin/pairing/poll", { code: p.code, secret: p.secret });
    if (a.key) {
      mkdirSync(d.dir, { recursive: true, mode: 0o700 });
      writeFileSync(key, a.key, { mode: 0o600, flag: "wx" });
      writeFileSync(join(d.dir, "config.json"), JSON.stringify({ ingest: `${at.origin}/ingest` }) + "\n", { mode: 0o600 });
      return say(`Connected. The key is saved in ${key}.`);
    }
    if (a.state !== "waiting") throw new Error(a.state === "refused" ? "you said no in the browser; nothing was saved" : "the code has ended; run this again");
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href)
  connect(process.argv[2] ?? "", { dir: process.env.BITLOOPS_DIR ?? join(homedir(), ".bitloops") })
    .catch((e: Error) => { console.error(e.message === "Invalid URL" ? "usage: node auth/connect.ts https://<server>" : e.message); process.exitCode = 1; });
