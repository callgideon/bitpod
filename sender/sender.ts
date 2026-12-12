// The capture sender, spool and shipper (bitloops unit T-03; contract C-2).
// Runs at the gateway; deployed by the production gateway team on the owner's word.
//
// Contract, so a gateway in any language can be its own sender (one writer id
// per process, since a starting sender cuts the open file its writer left):
//   1. after the reply has gone back, fill the line (requestLine below) and
//      append it to <spool>/open-<writer>.jsonl; never fail or wait the request;
//   2. past `spoolBytes` in the spool, do not take the line, count it;
//   3. every `batchSeconds`, or before a line would take the file past
//      `batchBytes` (never over MAX_BATCH_BYTES), cut: rename the open file to
//      <spool>/cut/<raw key, "/" as "!">.jsonl.part, the key fixed at the cut,
//      fsync it off the request path, then drop ".part"; the shipper sends only
//      whole ".jsonl" files;
//   4. the shipper sends each cut file to ingest under its key and deletes it
//      only after ingest answers 200 or 201; any other answer keeps it in the
//      spool, inside the cap, and the heartbeat says how many are stuck.
// Two losses exist and no third: lines beyond the cap, and a lost disk (D-195).
import { close, closeSync, fstatSync, fsync, fsyncSync, ftruncateSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, writeSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { promisify } from "node:util";
import { zstdCompress } from "node:zlib";
import { rawKey, type RawScope } from "./raw-key.ts";

const zstd = promisify(zstdCompress);
const enc = (key: string) => key.replaceAll("/", "!");
const dec = (name: string) => name.replaceAll("!", "/");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

// Fields every `request` line should carry (T section 2), and one of `reply`
// or `error`. A missing one is written with `flags` naming it, never refused
// (owner, B40).
export const REQUIRED = ["event_id", "conversation_id", "end_user_id", "model", "requested_at", "request_body"] as const;

// Canonical JSON: object keys in a fixed order, so equal tool lists hash equal.
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

// The system prompt's text, by the rule the daily build reads it with (loops-sync, 12 Dec), so a request has one id
// whoever makes it: the `system` field (Anthropic shape), else every message whose role is `system`, in order, joined
// with nothing. A `developer` message is not counted. Given as blocks, it is the text of the text blocks joined with
// "\n". prompt-id.vectors.json holds the cases.
function systemPrompt(req: Record<string, unknown> | undefined): string {
  const text = (v: unknown): string => typeof v === "string" ? v
    : Array.isArray(v) ? v.map((b) => (typeof b === "string" ? b : b?.text)).filter((t) => typeof t === "string").join("\n") : "";
  if (req?.system != null) return text(req.system);
  const messages = Array.isArray(req?.messages) ? (req.messages as ({ role?: string; content?: unknown } | null)[]) : [];
  return messages.filter((m) => m?.role === "system").map((m) => text(m!.content)).join("");
}

// The one builder of a `request` line's capture fields: prompt_id, tools_id
// (T section 2) and flags. The gateway or hook gives everything else; the
// sender fills event_id before calling this.
export function requestLine(line: Record<string, unknown>): Record<string, unknown> {
  const out = { ...line };
  const req = line.request_body as Record<string, unknown> | undefined; // the request as sent (the pack's name)
  const sys = systemPrompt(req);
  if (out.prompt_id === undefined && sys) out.prompt_id = sha(sys); // an empty prompt has no id
  if (out.tools_id === undefined && req?.tools !== undefined) out.tools_id = sha(canon(req.tools));
  const absent = (k: string) => out[k] === undefined || out[k] === null || out[k] === "";
  const missing = REQUIRED.filter(absent).map((k) => `missing:${k}`);
  if (absent("reply") && absent("error")) missing.push("missing:reply_or_error");
  if (missing.length) out.flags = [...new Set([...((out.flags as string[] | undefined) ?? []), ...missing])];
  return out;
}

// The most raw bytes one batch holds, whatever batchBytes says. Ingest refuses (413) a compressed batch over its own
// limit, which is never under 8 MiB (bitloops serve/ingest.ts); under that raw, a batch fits even if it does not compress.
export const MAX_BATCH_BYTES = 8_000_000;

export type SenderOptions = {
  dir: string; // the spool, on the sender's own disk
  writer: string;
  scope: RawScope;
  batchSeconds: number; // traffic.capture.batch_seconds
  batchBytes: number; // traffic.capture.batch_bytes
  spoolBytes: number; // traffic.capture.spool_bytes
  now?: () => Date;
};

// Since the spool began, kept in <spool>/counts.json so a restart keeps them.
// countsLost: times the counts file could not be read and the counts restarted at 0.
export type Counts = { seen: number; taken: number; notTaken: number; failed: number; shipErrors: number; countsLost: number };

function spoolSize(dir: string): number {
  let n = 0;
  for (const d of [dir, join(dir, "cut")])
    for (const f of readdirSync(d)) // a file may go between the list and the stat: another writer's shipper sent it
      if (f.endsWith(".jsonl") || f.endsWith(".part")) n += statSync(join(d, f), { throwIfNoEntry: false })?.size ?? 0;
  return n;
}

const gone = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";

export class Sender {
  readonly o: SenderOptions;
  counts: Counts = { seen: 0, taken: 0, notTaken: 0, failed: 0, shipErrors: 0, countsLost: 0 };
  stuck = 0; // cut files whose last send got an answer other than 200 or 201
  private fd = -1;
  private openBytes = 0;
  private openedAt = 0;
  private seq = 0;
  private used: number;
  private get openPath() { return join(this.o.dir, `open-${this.o.writer}.jsonl`); }
  private get countsPath() { return join(this.o.dir, `counts-${this.o.writer}.json`); }

  constructor(o: SenderOptions) {
    this.o = o;
    mkdirSync(join(o.dir, "cut"), { recursive: true });
    try { this.counts = { ...this.counts, ...JSON.parse(readFileSync(this.countsPath, "utf8")) }; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
        this.counts.countsLost = 1;
        console.error(`bitpod sender: the counts file could not be read (${(e as Error).message}); counts restart at 0`);
      }
    }
    for (const f of readdirSync(join(o.dir, "cut"))) // a cut whose fsync a kill interrupted: the bytes are there
      if (f.endsWith(".jsonl.part"))
        try { renameSync(join(o.dir, "cut", f), join(o.dir, "cut", f.slice(0, -".part".length))); }
        catch (e) { if (!gone(e)) throw e; } // a live writer's own cut, which finished first
    this.used = spoolSize(o.dir);
    try { if (statSync(this.openPath).size > 0) this.cut(); } catch {} // lines left by a killed process
  }

  private now() { return this.o.now?.() ?? new Date(); }

  // ponytail: counts are saved at each cut and shipper pass, not per line; a kill loses only the counts since then.
  saveCounts(): void {
    try { // to a temp name, then renamed: a kill never leaves half a counts file
      writeFileSync(`${this.countsPath}.tmp`, JSON.stringify(this.counts));
      renameSync(`${this.countsPath}.tmp`, this.countsPath);
    } catch { this.counts.failed++; }
  }

  // Called after the reply has gone back. Never throws, never waits on the network.
  capture(line: Record<string, unknown>): void {
    this.counts.seen++;
    try {
      const event_id = line.event_id ?? line.gateway_request_id ??
        sha(`${this.o.writer}\n${process.pid}\n${this.now().toISOString()}\n${++this.seq}\n${JSON.stringify(line)}`);
      const buf = Buffer.from(JSON.stringify(requestLine({ ...line, event_id })) + "\n");
      const max = Math.min(this.o.batchBytes, MAX_BATCH_BYTES);
      if (this.openedAt && (this.openBytes + buf.length > max || this.now().getTime() - this.openedAt >= this.o.batchSeconds * 1000)) this.cut();
      if (this.used + buf.length > this.o.spoolBytes) { this.counts.notTaken++; return; }
      if (this.fd < 0) { this.fd = openSync(this.openPath, "a"); this.openedAt = this.now().getTime(); }
      const n = writeSync(this.fd, buf); // to the OS at once: a killed process keeps the line
      if (n < buf.length) { // a disk filling up: take the half line back, or the next line is joined to it and both are lost
        ftruncateSync(this.fd, fstatSync(this.fd).size - n);
        this.counts.failed++;
        return;
      }
      this.openBytes += buf.length;
      this.used += buf.length;
      this.counts.taken++;
    } catch {
      this.counts.failed++;
    }
  }

  // The cut: the key is fixed here and kept in the file name, so a retry sends
  // the same key. The fsync runs off the request path (async), then ".part" goes.
  // `sync` waits for it, for a cut outside capture (tests, shutdown).
  cut(sync = false): string | null {
    const fd = this.fd;
    this.fd = -1;
    this.openBytes = 0;
    this.openedAt = 0;
    let size = 0;
    try { size = statSync(this.openPath).size; } catch { if (fd >= 0) closeSync(fd); return null; }
    if (!size) { if (fd >= 0) closeSync(fd); return null; }
    const key = rawKey({ scope: this.o.scope, kind: "request", cutAt: this.now(), writer: this.o.writer, batchId: randomUUID() });
    const part = join(this.o.dir, "cut", `${enc(key)}.jsonl.part`);
    renameSync(this.openPath, part); // the open fd follows the file
    const done = () => { try { renameSync(part, part.slice(0, -".part".length)); } catch {} };
    if (fd < 0) done();
    else if (sync) { fsyncSync(fd); closeSync(fd); done(); }
    else fsync(fd, () => close(fd, done));
    this.saveCounts();
    return key;
  }

  resync(): void { this.used = spoolSize(this.o.dir); }

  // Cut a batch that has sat open past its time even if no new line arrives. The fsync is not waited for (it would
  // block the gateway's event loop), so the batch ships on the next pass.
  tick(): void {
    if (this.openedAt && this.now().getTime() - this.openedAt >= this.o.batchSeconds * 1000) this.cut();
  }
}

export type ShipperOptions = { ingestUrl: string; token: string; fetch?: typeof fetch };
export type ShipResult = { sent: number; held: number; kept: number; stuck: number };

// One pass: send every cut file, oldest first. Off the request path. Nothing
// leaves the spool but on 200 or 201.
export async function ship(s: Sender, o: ShipperOptions): Promise<ShipResult> {
  const f = o.fetch ?? fetch;
  const r: ShipResult = { sent: 0, held: 0, kept: 0, stuck: 0 };
  const cutDir = join(s.o.dir, "cut");
  for (const name of readdirSync(cutDir).filter((n) => n.endsWith(".jsonl")).sort()) {
    const key = dec(name.slice(0, -".jsonl".length));
    let status = 0;
    try {
      const body = await zstd(await readFile(join(cutDir, name)));
      const res = await f(`${o.ingestUrl}/batch?key=${encodeURIComponent(key)}`, {
        method: "PUT", body: new Uint8Array(body), headers: { authorization: `Bearer ${o.token}` },
      });
      status = res.status;
    } catch { /* unreachable or killed: keep the file */ }
    if (status === 201 || status === 200) {
      await unlink(join(cutDir, name)).catch((e) => { if (!gone(e)) throw e; }); // another writer's shipper may have sent it too
      status === 201 ? r.sent++ : r.held++;
    }
    else if (status >= 400 && status < 500 && status !== 408 && status !== 429) r.stuck++; // ours to fix; kept and retried
    else r.kept++;
  }
  s.stuck = r.stuck;
  s.resync();
  s.saveCounts();
  return r;
}

export async function heartbeat(s: Sender, o: ShipperOptions): Promise<number> {
  const { seen, notTaken, failed } = s.counts;
  const res = await (o.fetch ?? fetch)(`${o.ingestUrl}/heartbeat`, {
    method: "POST", headers: { authorization: `Bearer ${o.token}` },
    body: JSON.stringify({ writer: s.o.writer, spoolBytes: spoolSize(s.o.dir), seen, notTaken, failed, stuck: s.stuck }),
  }).catch(() => null);
  return res?.status ?? 0;
}

// The running shipper: one pass and one heartbeat every batch_seconds. An error
// in a pass is counted, the heartbeat still goes and the next pass runs; it never ends the process.
export function startShipper(s: Sender, o: ShipperOptions): () => void {
  // an unset variable would go out as "Bearer undefined" and every batch would be refused without a word
  if (typeof o.token !== "string" || !o.token.trim()) throw new Error("startShipper: no token; set the one capture_add gave you");
  let busy = false;
  const t = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      try { s.tick(); await ship(s, o); }
      finally { await heartbeat(s, o); }
    } catch { s.counts.shipErrors++; }
    finally { busy = false; }
  }, s.o.batchSeconds * 1000);
  t.unref();
  return () => clearInterval(t);
}
