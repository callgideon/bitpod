// The proxy hook and the snippet: the capture for a product that calls its model directly or through its own
// proxy. One pinned package. It turns each finished call into the fields of the `request` line it can read off
// the call (FORMATS.md names) and hands them to the sender. The sender alone completes the line: `prompt_id`,
// `tools_id`, `event_id` when the provider gave none, and `flags` for each missing required field, so a line
// gets the same ids however it was captured.
//
// Fails open, always: nothing here runs before the reply has gone back to the caller, nothing here throws
// into the caller, and a failure only counts.
/** The sender as the hook sees it: `Sender.capture` (`sender/`), which completes the line, never throws and never waits on the network. */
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
  /** True when the body could not be read as text (a stream or a form); `request_body` is then left out and flagged. */
  request_unread?: boolean;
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
 * The fields of the `request` line one exchange gives (FORMATS.md). The body as sent goes in `request_body`; the
 * reply in `reply` (a streamed reply as its raw stream text), or the error in `error`, never both, so a failed
 * call is told from a reply. Bodies that are JSON are kept as JSON. Fields the call does not give are left out.
 */
export function requestLine(x: Exchange): Record<string, unknown> {
  const req = tryJson(x.request);
  const body = x.reply != null ? tryJson(x.reply) : undefined;
  const s = body ?? (x.reply ? fromStream(x.reply) : {});
  const usage = s.usage ?? {};
  const line: Record<string, unknown> = {
    ...(s.id ? { event_id: String(s.id) } : {}), // the provider's response id; else the sender makes one
    ...x.meta,
    model: s.model ?? req?.model,
    ...(x.request_unread ? { flags: ["unread:request_body"] } : { request_body: req ?? x.request }),
    ...(x.error != null ? { error: x.error } : { reply: body ?? x.reply }),
    http_status: x.status,
    requested_at: new Date(x.started_at).toISOString(),
    replied_at: new Date(x.ended_at).toISOString(),
    tokens_in: usage.prompt_tokens ?? usage.input_tokens,
    tokens_out: usage.completion_tokens ?? usage.output_tokens,
    tokens_cache_read: usage.prompt_tokens_details?.cached_tokens ?? usage.cache_read_input_tokens,
    tokens_cache_write: usage.cache_creation_input_tokens,
    finish_reason: s.finish_reason ?? body?.choices?.[0]?.finish_reason ?? body?.stop_reason,
    first_token_ms: x.first_byte_at != null ? x.first_byte_at - x.started_at : undefined,
  };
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
