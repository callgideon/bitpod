// The proxy hook and the snippet: the capture for a product that calls its model directly or through its own
// proxy. One pinned package. It hands each finished call to the sender, which spools it on the product's own
// disk and ships it.
//
// Fails open, always: nothing here runs before the reply has gone back to the caller, nothing here throws
// into the caller, and a failure only counts.
import { createHash } from "node:crypto";

/** The sender as the hook sees it: `Sender.capture`, which never throws or waits on the network. */
export interface Spool {
  capture(line: Record<string, unknown>): void;
}

/** What the customer knows about a call that the call itself does not say. */
export type CallMeta = { conversation_id?: string; end_user_id?: string; turn_index?: number; group_key?: string };

/** One finished call, as a proxy has it after it sent the reply. */
export type Exchange = {
  url: string;
  /** The request body as sent. */
  request: string;
  status?: number;
  /** The reply body as received, or the error when there was no reply. */
  reply?: string;
  error?: string;
  started_at: number;
  first_byte_at?: number;
  ended_at: number;
  meta?: CallMeta;
};

export type HookCounts = { captured: number; failed: number };

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** JSON with keys in a fixed order, so the same tool definitions always hash the same. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

const tryJson = (s?: string): any => { try { return s ? JSON.parse(s) : undefined; } catch { return undefined; } };

/** The last `data:` chunk of a streamed reply that carries the field, read from the raw stream text. */
function fromStream(reply: string): { id?: string; usage?: any; finish_reason?: string; model?: string } {
  const out: { id?: string; usage?: any; finish_reason?: string; model?: string } = {};
  for (const line of reply.split("\n")) {
    if (!line.startsWith("data:")) continue;
    const c = tryJson(line.slice(5).trim());
    if (!c) continue;
    out.id ??= c.id;
    out.model ??= c.model;
    if (c.usage) out.usage = c.usage;
    const fr = c.choices?.[0]?.finish_reason;
    if (fr) out.finish_reason = fr;
  }
  return out;
}

/**
 * The `request` line for one exchange (FORMATS.md). The reply is kept whole as received;
 * fields the body does not give are left out, and `flags` names the required ones missing; a line is never refused.
 */
export function requestLine(x: Exchange): Record<string, unknown> {
  const req = tryJson(x.request) ?? {};
  const body = tryJson(x.reply);
  const s = body ?? (x.reply ? fromStream(x.reply) : {});
  const usage = s.usage ?? {};
  const system = (req.messages ?? []).filter((m: any) => m?.role === "system" || m?.role === "developer");
  const line: Record<string, unknown> = {
    ...(s.id ? { event_id: String(s.id) } : {}), // the provider's response id; else the sender makes one
    ...x.meta,
    model: s.model ?? req.model,
    request: x.request,
    reply: x.reply ?? x.error ?? null,
    http_status: x.status ?? null,
    requested_at: new Date(x.started_at).toISOString(),
    replied_at: new Date(x.ended_at).toISOString(),
    tokens_in: usage.prompt_tokens ?? usage.input_tokens,
    tokens_out: usage.completion_tokens ?? usage.output_tokens,
    tokens_cache_read: usage.prompt_tokens_details?.cached_tokens ?? usage.cache_read_input_tokens,
    tokens_cache_write: usage.cache_creation_input_tokens,
    finish_reason: s.finish_reason ?? body?.choices?.[0]?.finish_reason ?? body?.stop_reason,
    first_token_ms: x.first_byte_at != null ? x.first_byte_at - x.started_at : undefined,
    prompt_id: system.length ? sha(canonical(system.map((m: any) => m.content))) : undefined,
    tools_id: req.tools ? sha(canonical(req.tools)) : undefined,
  };
  const flags = ["end_user_id", "conversation_id"].filter((k) => line[k] == null).map((k) => `missing:${k}`);
  if (flags.length) line.flags = flags;
  for (const k of Object.keys(line)) if (line[k] === undefined) delete line[k];
  return line;
}

/**
 * The proxy hook: a customer's proxy calls this after it has sent the reply. It never throws; a failure counts.
 */
export function captureExchange(spool: Spool, x: Exchange, counts?: HookCounts): void {
  try {
    spool.capture(requestLine(x));
    if (counts) counts.captured++;
  } catch {
    if (counts) counts.failed++;
  }
}
