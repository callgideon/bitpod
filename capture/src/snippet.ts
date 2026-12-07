// The snippet, for a customer whose code calls its model directly. It wraps the `fetch` their model
// client uses (OpenAI-compatible clients take one), returns the provider's response untouched, and reads a
// copy of the body on the side once the caller has it. A failure of ours never reaches the caller.
import { captureExchange, type CallMeta, type HookCounts, type Spool } from "./hook.ts";

export type SnippetOptions = {
  spool: Spool;
  /** Which calls are model calls; all of them by default. */
  match?: (url: string) => boolean;
  /** What the call does not say itself: conversation, end user, turn. */
  meta?: (url: string, init?: RequestInit) => CallMeta | undefined;
  counts?: HookCounts;
};

const urlOf = (input: RequestInfo | URL) => (typeof input === "string" ? input : input instanceof URL ? input.href : input.url);

/** The body as text when it can be read without touching the caller's copy; undefined when it cannot. */
function bodyText(body: BodyInit | null | undefined): string | undefined {
  if (body == null) return "";
  if (typeof body === "string") return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(body);
  if (ArrayBuffer.isView(body)) return new TextDecoder().decode(body);
  return undefined; // a stream, a form or a blob: not read, and flagged
}

/** Wraps a `fetch`. The wrapped one resolves when the provider's does, with the provider's own response. */
export function wrapFetch(f: typeof fetch, o: SnippetOptions): typeof fetch {
  const counts = o.counts ?? { captured: 0, failed: 0 };
  return async (input, init) => {
    const started_at = Date.now();
    let url = "", request = "", unread = false, meta: CallMeta | undefined, on = false;
    let reqCopy: Request | undefined;
    try {
      url = urlOf(input);
      on = o.match ? o.match(url) : true;
      if (on) {
        if (input instanceof Request && init?.body === undefined) reqCopy = input.clone(); // read on the side, later
        else {
          const t = bodyText(init?.body);
          if (t === undefined) unread = true;
          else request = t;
        }
        meta = o.meta?.(url, init);
      }
    } catch { counts.failed++; on = false; }

    let res: Response;
    try {
      res = await f(input, init);
    } catch (e) {
      // The caller gets the provider's own error at once; the capture is handed off to run after it.
      if (on) {
        const ended_at = Date.now();
        setImmediate(() => captureExchange(o.spool, { url, request, request_unread: unread || !!reqCopy, error: String((e as Error)?.message ?? e), started_at, ended_at, meta }, counts));
      }
      throw e;
    }
    if (!on) return res;
    try {
      const copy = res.clone();
      // On the side: never awaited by the caller.
      // ponytail: the reply copy is held whole in memory until the stream ends, so the ceiling is the largest
      // reply; spill to the spool in pieces if replies grow past what a process should hold.
      void (async () => {
        if (reqCopy) request = await reqCopy.text();
        let reply = "", first_byte_at: number | undefined;
        const dec = new TextDecoder();
        if (copy.body) {
          const reader = copy.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            first_byte_at ??= Date.now();
            reply += dec.decode(value, { stream: true });
          }
          reply += dec.decode();
        }
        captureExchange(o.spool, { url, request, request_unread: unread, status: res.status, reply, started_at, first_byte_at, ended_at: Date.now(), meta }, counts);
      })().catch(() => { counts.failed++; });
    } catch { counts.failed++; }
    return res;
  };
}
