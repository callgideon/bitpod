// The upload hook (bitloops unit U12; contract C-3). Runs on the host's Stop
// hook after each turn. For a transcript that shows a bitloops session id
// (ses_...), it sends the new piece since its cursor, scrubbed on this
// machine, to ingest, keyed by (chat id, offset). The cursor moves only after
// ingest has the piece, so offsets per chat are gap-free; a piece is resent
// with the same offset and cut time until it lands, so it lands once.
// It never fails the turn: every error is printed as one line and exit is 0.
import { execFile } from "node:child_process";
import { createHmac, randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { SCRUB_VERSION, scrubText } from "./scrub.ts";

export const PROTOCOL = "2026-12-07"; // the hook's protocol date, sent with every upload
export const CAN = ["chat_piece", "renew"]; // what this hook can do
export const HOOK_VERSION = "0.2.6"; // sent with every upload; the chat line keeps it
// A bitloops session id as the router mints it: ses_ and 16 to 40 letters and
// digits, at least one a digit, so words such as ses_configuration never match.
// AD-41: the chat handle is chs_ behind the router's flag; ses_ ones stay valid until L-T20
const SESSION_ID = /\b(?:ses_(?=[A-Za-z]*[0-9])[A-Za-z0-9]{16,40}|chs_[A-Za-z0-9]{32})\b/; // a chs_ handle may hold no digit (read-l on bitloops 2587)
const SESSION_IDS = new RegExp(SESSION_ID.source, "g");
// A bitloops call as Claude Code writes it: mcp__bitloops__<tool>, or mcp__plugin_bitloops_bitloops__<tool> from the plugin.
// A chat counts as a bitloops chat only when one line holds such a call and a session id (every call after the first
// status passes its session), so an id pasted or read into another chat never sends that chat.
const BITLOOPS_CALL = /mcp__(?:plugin_bitloops_)?bitloops__/;
// The bitloops-next profile's server is `bit` (S4-L-T15): mcp__bit__<tool>, or mcp__plugin_bitloops-next_bit__<tool>.
// Matched only in that profile (auth set): a default install's other server named `bit` never sends a chat (read-m on #53).
const BIT_CALL = /mcp__(?:plugin_bitloops-next_)?bit__/;
// ponytail: a Codex rollout still counts on the id alone, until its call's shape is pinned from a real rollout (U1)
const isCodex = (tp: string) => /(?:^|[\\/])rollout-[^\\/]*\.jsonl$/.test(tp);
function bitloopsChat(text: string, tp: string, bit = false): boolean {
  if (isCodex(tp)) return SESSION_ID.test(text);
  return text.split("\n").some((l) => (BITLOOPS_CALL.test(l) || (bit && BIT_CALL.test(l))) && SESSION_ID.test(l));
}
const PIECE_BYTES = 4 << 20; // most bytes in one piece; a longer backlog goes as several
const LOCK_STALE_MS = 120_000;
const SEND_TIMEOUT_MS = 30_000; // well inside the lock's stale time, so a stale lock never meets a send in flight

export type HookInput = { session_id?: string; transcript_path?: string | null };
/** `auth`: the bearer token from another source than ~/.bitloops/key (the bitloops-next profile's `bit auth header`); it renews itself. */
export type Config = { dir: string; ingestUrl: string; fetch?: typeof fetch; now?: () => Date; pieceBytes?: number; auth?: () => Promise<string> };
// seen: every bitloops session id the transcript shows up to its current end (scanned so far), the latest
// last; sent with every piece, so ingest can file a piece of a long chat that came before the first id (core draft 33)
type Cursor = { offset: number; marked: boolean; seen?: string[]; scanned?: number; pending: { offset: number; end: number; cutAt: string; skipped?: boolean } | null };
export type Answer = "ok" | "upgrade_available" | "too_old" | "disabled";
export type RunResult = { sent: number; answer?: Answer; note?: string; skipped?: number };

const readJson = <T>(p: string, d: T): T => { try { return JSON.parse(readFileSync(p, "utf8")) as T; } catch { return d; } };
function writeJson(p: string, v: unknown): void {
  writeFileSync(`${p}.tmp`, JSON.stringify(v), { mode: 0o600 });
  renameSync(`${p}.tmp`, p);
}

// A per-machine secret, made once, so the chat id is a keyed hash: the host's
// raw session id never leaves this machine (05-storage.md section 3).
function salt(dir: string): string {
  const p = join(dir, "salt");
  try { return readFileSync(p, "utf8").trim(); } catch {}
  const s = randomBytes(32).toString("hex");
  writeFileSync(p, s, { mode: 0o600, flag: "wx" });
  return readFileSync(p, "utf8").trim();
}
const hmac = (k: string, v: string) => createHmac("sha256", k).update(v).digest("hex");

function readBytes(path: string, from: number, max: number): Buffer {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(max);
    const n = readSync(fd, buf, 0, max, from);
    return buf.subarray(0, n);
  } finally { closeSync(fd); }
}

// One run per transcript at a time: two Stop hooks of one chat must not race on its cursor.
function lock(p: string): (() => void) | null {
  try { mkdirSync(p); }
  catch {
    try { if (Date.now() - statSync(p).mtimeMs < LOCK_STALE_MS) return null; rmdirSync(p); mkdirSync(p); }
    catch { return null; }
  }
  return () => { try { rmdirSync(p); } catch {} };
}

export async function run(input: HookInput, c: Config): Promise<RunResult> {
  const tp = input.transcript_path;
  if (!tp || !input.session_id) return { sent: 0, note: "no transcript path" };
  let key = c.auth ? await c.auth() : readFileSync(join(c.dir, "key"), "utf8").trim();
  if (!key) throw new Error(c.auth ? "bit auth header gave no token; run bit login" : `${join(c.dir, "key")} is empty; move it away and run auth/connect.mjs again`); // never "Bearer " to ingest
  mkdirSync(join(c.dir, "cursors"), { recursive: true, mode: 0o700 });
  const chatId = hmac(salt(c.dir), `chat:${input.session_id}`).slice(0, 40);
  const curPath = join(c.dir, "cursors", `${chatId}.json`);
  const lockPath = `${curPath}.lock`;
  const unlock = lock(lockPath);
  if (!unlock) return { sent: 0, note: "another run holds this chat" };
  try {
    const cur = readJson<Cursor>(curPath, { offset: 0, marked: false, pending: null });
    const size = statSync(tp).size;
    if (size < cur.offset) return { sent: 0, note: "the transcript is shorter than what was sent; nothing more goes for this chat" };
    if (!cur.marked) {
      // Only a chat with a bitloops call naming its session is sent; the whole chat then goes, from its start.
      if (!bitloopsChat(readBytes(tp, 0, Math.min(size, 64 << 20)).toString("utf8"), tp, !!c.auth)) return { sent: 0, note: "not a bitloops chat" };
      cur.marked = true;
      writeJson(curPath, cur);
    }
    scanSessions(tp, cur, size);
    const sessions = cur.seen ?? [];
    let sent = 0, skipped = 0, answer: Answer | undefined;
    for (;;) {
      if (!cur.pending) {
        const raw = readBytes(tp, cur.offset, Math.min(size - cur.offset, c.pieceBytes ?? PIECE_BYTES));
        let end = raw.lastIndexOf(0x0a) + 1, skip = false; // whole lines only
        if (end <= 0 && raw.length === (c.pieceBytes ?? PIECE_BYTES)) {
          // one line longer than a piece: it goes as a counted placeholder, so offsets stay gap-free
          const nl = nextNewline(tp, cur.offset + raw.length, size);
          if (nl < 0) break; // the line is still being written
          end = nl + 1 - cur.offset;
          skip = true;
        }
        if (end <= 0) break;
        cur.pending = { offset: cur.offset, end: cur.offset + end, cutAt: (c.now?.() ?? new Date()).toISOString(), ...(skip ? { skipped: true } : {}) };
        writeJson(curPath, cur); // fixed before the send, so a retry sends the same piece
      }
      const p = cur.pending;
      let piece: string;
      if (p.skipped) {
        piece = JSON.stringify({ bitloops_hook: "line skipped: longer than one piece", bytes: p.end - p.offset }) + "\n";
      } else {
        // the host's own session id never leaves this machine: it is replaced by the chat id
        const text = readBytes(tp, p.offset, p.end - p.offset).toString("utf8").split(input.session_id).join(chatId);
        piece = scrubText(text);
      }
      try { const t = new Date(); utimesSync(lockPath, t, t); } catch {} // the lock stays fresh across a long backlog
      const res = await (c.fetch ?? fetch)(`${c.ingestUrl}/chat`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ protocol: PROTOCOL, version: HOOK_VERSION, scrub: SCRUB_VERSION, can: CAN, chat_id: chatId, offset: p.offset, end: p.end, cut_at: p.cutAt, sessions, piece }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      const body = (await res.json().catch(() => ({}))) as { answer?: Answer; renew?: boolean };
      answer = body.answer;
      if (res.status !== 200 && res.status !== 201) return { sent, answer, note: `ingest answered ${res.status}; the piece waits for the next turn` };
      cur.offset = p.end;
      cur.pending = null;
      writeJson(curPath, cur);
      sent++;
      if (p.skipped) skipped++;
      if (body.renew && !c.auth) key = (await renew(c, key)) ?? key; // `bit` renews its own
      if (answer === "too_old" || answer === "disabled") break;
    }
    return { sent, answer, ...(skipped ? { skipped, note: `${skipped} line(s) longer than a piece went as placeholders` } : {}) };
  } finally { unlock(); }
}

// Key renewal: when ingest says the key is near its end, ask for a new one with
// the old, and swap the file in one step so a run never reads half a key.
async function renew(c: Config, old: string): Promise<string | undefined> {
  // at the origin: ingestUrl is <origin>/ingest (connect.mjs), and ingest renews at /key/renew only
  const res = await (c.fetch ?? fetch)(new URL("/key/renew", c.ingestUrl), { method: "POST", headers: { authorization: `Bearer ${old}` }, signal: AbortSignal.timeout(SEND_TIMEOUT_MS) }).catch(() => null);
  const k = res?.ok ? ((await res.json().catch(() => ({}))) as { key?: string }).key : undefined;
  // sign-in's form (bitloops access PERSON_KEY): the secret is base64url and may hold - and _
  if (!k || !/^bl_(?:live|test)_[A-Za-z0-9]{16}_[A-Za-z0-9_-]{43}$/.test(k)) return; // try again next turn
  writeFileSync(join(c.dir, "key.tmp"), k + "\n", { mode: 0o600 });
  renameSync(join(c.dir, "key.tmp"), join(c.dir, "key"));
  return k;
}

// Session ids from where the last scan stopped to the transcript's end, in order; each id kept once, at its
// latest place. Chunks overlap by an id's length, so an id across a boundary is found.
function scanSessions(tp: string, cur: Cursor, size: number): void {
  const CHUNK = 4 << 20, OVERLAP = 64;
  const found: string[] = [];
  for (let at = Math.max(0, (cur.scanned ?? 0) - OVERLAP); at < size; at += CHUNK - OVERLAP) {
    found.push(...(readBytes(tp, at, Math.min(CHUNK, size - at)).toString("utf8").match(SESSION_IDS) ?? []));
    if (at + CHUNK >= size) break;
  }
  const order = [...(cur.seen ?? []), ...found];
  cur.seen = order.filter((x, i) => order.lastIndexOf(x) === i).slice(-64);
  cur.scanned = size;
}

function nextNewline(path: string, from: number, size: number): number {
  for (let at = from; at < size; at += 1 << 20) {
    const i = readBytes(path, at, Math.min(1 << 20, size - at)).indexOf(0x0a);
    if (i >= 0) return at + i;
  }
  return -1;
}

const LINES: Record<Answer, string> = {
  ok: "",
  upgrade_available: "bitloops: a newer hook is available; your agent can update it.",
  too_old: "bitloops: this hook is too old and has stopped sending; ask your agent to update it.",
  disabled: "bitloops: the hook is switched off for this account.",
};

/**
 * The bitloops-next profile's credential (S4-L-T15): `bit auth header`, which prints {"Authorization": "Bearer <token>"}.
 * STUB until S1's `bit` CLI ships: with no `bit` on the machine, the key file of today, so the profile works meanwhile.
 */
export function bitAuth(dir: string, exec: (cmd: string, args: string[]) => Promise<string> = (cmd, args) =>
  new Promise((ok, no) => execFile(cmd, args, { timeout: 10_000 }, (e, out) => (e ? no(e) : ok(String(out)))))): () => Promise<string> {
  return async () => {
    let out: string;
    try { out = await exec("bit", ["auth", "header"]); }
    catch (e) {
      if ((e as { code?: string }).code !== "ENOENT") throw new Error("bit auth header failed; run bit login");
      return readFileSync(join(dir, "key"), "utf8").trim(); // the stub: no `bit` yet
    }
    const h = (() => { try { return JSON.parse(out) as { Authorization?: unknown }; } catch { return {}; } })().Authorization;
    const m = typeof h === "string" ? /^Bearer (\S+)$/.exec(h) : null;
    if (!m) throw new Error("bit auth header gave no bearer token; run bit login");
    return m[1]!;
  };
}

// Entry point for the host's Stop hook: stdin is the host's JSON. The real path, as connect.mjs: a plugin or a clone
// behind a link (macOS's /var, a linked home) would otherwise never run, and say nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let raw = "";
  for await (const ch of process.stdin) raw += ch;
  const dir = process.env.BITLOOPS_DIR ?? join(homedir(), ".bitloops");
  const cfg = readJson<{ ingest?: string }>(join(dir, "config.json"), {});
  const ingestUrl = process.env.BITLOOPS_INGEST ?? cfg.ingest;
  try {
    if (!ingestUrl) throw new Error(`no ingest address in ${join(dir, "config.json")}`);
    const r = await run(JSON.parse(raw || "{}") as HookInput, { dir, ingestUrl, ...(process.env.BITLOOPS_AUTH === "bit" && { auth: bitAuth(dir) }) });
    if (r.answer && LINES[r.answer]) console.error(LINES[r.answer]);
    if (r.skipped || r.note?.startsWith("ingest answered")) console.error(`bitloops: ${r.note}`); // a refused key is said, not kept quiet
  } catch (e) {
    console.error(`bitloops hook: ${(e as Error).message}`);
  }
  process.exit(0);
}
