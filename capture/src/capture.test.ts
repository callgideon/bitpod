import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { setTimeout as wait } from "node:timers/promises";
import { captureExchange, requestLine, type Spool } from "./hook.ts";
import { wrapFetch } from "./snippet.ts";

// A made-up model endpoint: /json answers at once; /stream sends three chunks 150 ms apart.
let server: Server, base: string;
before(async () => {
  server = createServer((req, res) => {
    req.resume();
    if (req.url === "/json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "resp_1", model: "m-1", choices: [{ finish_reason: "stop", message: { content: "hi" } }],
        usage: { prompt_tokens: 7, completion_tokens: 2 } }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.flushHeaders();
    const chunks = [
      `data: {"id":"resp_2","model":"m-1","choices":[{"delta":{"content":"a"}}]}\n\n`,
      `data: {"id":"resp_2","choices":[{"delta":{"content":"b"},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n`,
      `data: [DONE]\n\n`,
    ];
    let i = 0;
    const t = setInterval(() => { res.write(chunks[i++]); if (i === chunks.length) { clearInterval(t); res.end(); } }, 150);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(() => server.close());

const BODY = JSON.stringify({ model: "m-1", messages: [{ role: "system", content: "be brief" }, { role: "user", content: "hello" }], tools: [{ b: 1, a: 2 }] });
const collector = () => { const lines: Record<string, unknown>[] = []; return { lines, spool: { capture: (l: Record<string, unknown>) => { lines.push(l); } } }; };
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await wait(20); };

test("the snippet never slows the customer's request: it resolves at the provider's headers", async () => {
  const { lines, spool } = collector();
  const slowSpool: Spool = { capture: (l) => { const t = Date.now(); while (Date.now() - t < 300); spool.capture(l); } };
  const wrapped = wrapFetch(fetch, { spool: slowSpool, meta: () => ({ conversation_id: "c1", end_user_id: "u1" }) });
  const t0 = Date.now();
  const res = await wrapped(`${base}/stream`, { method: "POST", body: BODY });
  assert.ok(Date.now() - t0 < 140, "resolved before the first chunk");
  const text = await res.text(); // the caller reads the whole stream, as it would without us
  assert.match(text, /\[DONE\]/);
  await until(() => lines.length > 0);
  const l = lines[0];
  assert.equal(l.reply, text); // a stream is kept as its raw text
  assert.deepEqual(l.request_body, JSON.parse(BODY));
  assert.equal("error" in l, false);
  assert.deepEqual([l.event_id, l.model, l.tokens_in, l.tokens_out, l.finish_reason, l.http_status], ["resp_2", "m-1", 5, 2, "stop", 200]);
  assert.ok((l.first_token_ms as number) >= 100);
  assert.deepEqual([l.conversation_id, l.end_user_id, l.flags], ["c1", "u1", undefined]);
  // the sender completes the line: the hook makes no prompt_id, tools_id or missing-field flags of its own
  assert.equal("prompt_id" in l || "tools_id" in l, false);
});

test("the snippet never fails the customer's request: a spool that throws changes nothing", async () => {
  const counts = { captured: 0, failed: 0 };
  const broken: Spool = { capture: () => { throw new Error("disk full"); } };
  const wrapped = wrapFetch(fetch, { spool: broken, counts, meta: () => { throw new Error("bad meta"); } });
  const res = await wrapped(`${base}/json`, { method: "POST", body: BODY });
  const plain = await (await fetch(`${base}/json`, { method: "POST", body: BODY })).json();
  assert.deepEqual(await res.json(), plain);
  await until(() => counts.failed > 0);
  assert.equal(counts.failed, 1); // meta threw: this call is not captured, the request is untouched
  const r2 = await wrapFetch(fetch, { spool: broken, counts })(`${base}/json`, { method: "POST", body: BODY });
  assert.equal(r2.status, 200);
  await r2.text();
  await until(() => counts.failed > 1);
  assert.equal(counts.failed, 2);
});

test("a provider's error reaches the caller at once, as it was; the capture runs after, as an error", async () => {
  const { lines, spool } = collector();
  const err = new TypeError("fetch failed");
  const wrapped = wrapFetch(async () => { throw err; }, { spool });
  await assert.rejects(wrapped(`${base}/json`, { method: "POST", body: BODY }), (e) => e === err);
  assert.equal(lines.length, 0, "nothing was written before the caller had its error");
  await until(() => lines.length > 0);
  assert.equal(lines[0].error, "fetch failed");
  assert.equal("reply" in lines[0] || "http_status" in lines[0], false);
});

test("a byte body is read; a stream body is flagged, never captured as empty; a Request's body is read on the side", async () => {
  const { lines, spool } = collector();
  const wrapped = wrapFetch(fetch, { spool });
  await (await wrapped(`${base}/json`, { method: "POST", body: new TextEncoder().encode(BODY) })).text();
  await (await wrapped(`${base}/json`, { method: "POST", body: new Blob([BODY]) })).text();
  await (await wrapped(new Request(`${base}/json`, { method: "POST", body: BODY }))).text();
  await until(() => lines.length === 3);
  assert.deepEqual(lines[0].request_body, JSON.parse(BODY));
  assert.deepEqual([lines[1].request_body, lines[1].flags], [undefined, ["unread:request_body"]]);
  assert.deepEqual(lines[2].request_body, JSON.parse(BODY));
});

test("calls that do not match are passed through and not captured", async () => {
  const { lines, spool } = collector();
  const res = await wrapFetch(fetch, { spool, match: (u) => u.includes("/v1/") })(`${base}/json`);
  await res.text();
  await wait(50);
  assert.equal(lines.length, 0);
});

test("the proxy hook: the fields the call gives, in FORMATS.md names; reply and error never both", () => {
  const { lines, spool } = collector();
  const reply = JSON.stringify({ id: "r", choices: [{ finish_reason: "length" }], usage: { input_tokens: 3, output_tokens: 4 } });
  captureExchange(spool, { url: "/v1/chat", request: BODY, status: 200, reply, started_at: 0, first_byte_at: 40, ended_at: 90 });
  const l = lines[0];
  assert.deepEqual([l.event_id, l.tokens_in, l.tokens_out, l.finish_reason, l.first_token_ms, l.http_status], ["r", 3, 4, "length", 40, 200]);
  assert.deepEqual(l.reply, JSON.parse(reply));
  assert.equal(l.model, "m-1");
  const failed = requestLine({ url: "", request: BODY, error: "timeout", started_at: 0, ended_at: 1 });
  assert.deepEqual([failed.error, "reply" in failed], ["timeout", false]);
  assert.doesNotThrow(() => captureExchange({ capture: () => { throw new Error("x"); } }, { url: "", request: "", started_at: 0, ended_at: 0 }));
});

test("one package: @cambria-labs/capture exports the sender beside the hook and the snippet", async () => {
  const pkg = await import("./index.ts");
  for (const name of ["Sender", "startShipper", "wrapFetch", "captureExchange"]) assert.equal(typeof (pkg as any)[name], "function", name);
});
