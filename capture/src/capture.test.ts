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
  assert.equal(l.reply, text);
  assert.equal(l.request, BODY);
  assert.deepEqual([l.event_id, l.model, l.tokens_in, l.tokens_out, l.finish_reason, l.http_status], ["resp_2", "m-1", 5, 2, "stop", 200]);
  assert.ok((l.first_token_ms as number) >= 100);
  assert.deepEqual([l.conversation_id, l.end_user_id, l.flags], ["c1", "u1", undefined]);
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

test("a provider's error reaches the caller as it was, and is captured", async () => {
  const { lines, spool } = collector();
  const err = new TypeError("fetch failed");
  const wrapped = wrapFetch(async () => { throw err; }, { spool });
  await assert.rejects(wrapped(`${base}/json`, { method: "POST", body: BODY }), (e) => e === err);
  assert.equal(lines[0].reply, "fetch failed");
  assert.equal(lines[0].http_status, null);
});

test("calls that do not match are passed through and not captured", async () => {
  const { lines, spool } = collector();
  const res = await wrapFetch(fetch, { spool, match: (u) => u.includes("/v1/") })(`${base}/json`);
  await res.text();
  await wait(50);
  assert.equal(lines.length, 0);
});

test("the proxy hook: the request line, hashes made at capture, missing ids flagged", () => {
  const { lines, spool } = collector();
  const reply = JSON.stringify({ id: "r", choices: [{ finish_reason: "length" }], usage: { input_tokens: 3, output_tokens: 4 } });
  captureExchange(spool, { url: "/v1/chat", request: BODY, status: 200, reply, started_at: 0, first_byte_at: 40, ended_at: 90 });
  const l = lines[0];
  assert.deepEqual([l.event_id, l.tokens_in, l.tokens_out, l.finish_reason, l.first_token_ms], ["r", 3, 4, "length", 40]);
  assert.deepEqual(l.flags, ["missing:end_user_id", "missing:conversation_id"]);
  // the same tools in another key order give the same tools_id
  const other = requestLine({ url: "", request: BODY.replace('{"b":1,"a":2}', '{"a":2,"b":1}'), started_at: 0, ended_at: 1 });
  assert.equal(other.tools_id, l.tools_id);
  assert.equal(other.prompt_id, l.prompt_id);
  assert.doesNotThrow(() => captureExchange({ capture: () => { throw new Error("x"); } }, { url: "", request: "", started_at: 0, ended_at: 0 }));
});
