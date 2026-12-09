import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "./connect.mjs";

const server = (polls: object[]) => (async (u: string | URL | Request) =>
  Response.json(String(u).endsWith("/poll") ? polls.shift() : { link: "https://bitloops.test/signin/approve", code: "ABCDEFGH", secret: "made-up" })) as typeof fetch;

test("a yes saves the key for its person only and never prints it; a second run leaves it alone", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "connect-")), ".bitloops"), said: string[] = [];
  const d = { dir, waitMs: 1, say: (l: string) => void said.push(l), fetch: server([{ state: "waiting" }, { key: "made-up-key" }]) };
  await connect("https://bitloops.test/mcp", d);
  assert.equal(readFileSync(join(dir, "key"), "utf8"), "made-up-key");
  assert.equal(statSync(join(dir, "key")).mode & 0o777, 0o600);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  const cfg = JSON.parse(readFileSync(join(dir, "config.json"), "utf8"));
  assert.equal(cfg.ingest, "https://bitloops.test/ingest");
  assert.match(cfg.machine, /-[0-9a-f]{6}$/);
  assert.ok(said.join().includes("ABCDEFGH") && !said.join().includes("made-up-key"));
  await assert.rejects(connect("https://bitloops.test", d), /already there/);
});

test("a no, an ended code and a plain http address save nothing", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "connect-")), ".bitloops"), d = { dir, waitMs: 1, say: () => {} };
  await assert.rejects(connect("https://bitloops.test", { ...d, fetch: server([{ state: "refused" }]) }), /said no/);
  await assert.rejects(connect("https://bitloops.test", { ...d, fetch: server([{ state: "gone" }]) }), /ended/);
  await assert.rejects(connect("http://bitloops.test", d), /https/);
  assert.ok(!existsSync(dir));
});

test("a poll that fails on our side (the network, a 5xx) is asked again; a 4xx is not", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "connect-")), ".bitloops"), said: string[] = [];
  const answers: (object | number | Error)[] = [{ state: "waiting" }, new TypeError("fetch failed"), 500, 503, { key: "made-up-key" }];
  const flaky = (async (u: string | URL | Request) => {
    if (!String(u).endsWith("/poll")) return Response.json({ link: "https://bitloops.test/signin/approve", code: "ABCDEFGH", secret: "made-up" });
    const next = answers.shift()!;
    if (next instanceof Error) throw next;
    return typeof next === "number" ? Response.json({ error: "internal error" }, { status: next }) : Response.json(next);
  }) as typeof fetch;
  await connect("https://bitloops.test", { dir, waitMs: 1, say: (l: string) => void said.push(l), fetch: flaky });
  assert.equal(readFileSync(join(dir, "key"), "utf8"), "made-up-key");
  assert.equal(said.filter((l) => l.includes("did not answer")).length, 1, "said once");
  const dir2 = join(mkdtempSync(join(tmpdir(), "connect-")), ".bitloops");
  const bad = (async (u: string | URL | Request) => String(u).endsWith("/poll") ? Response.json({ error: "bad request" }, { status: 400 })
    : Response.json({ link: "x", code: "C", secret: "s" })) as typeof fetch;
  await assert.rejects(connect("https://bitloops.test", { dir: dir2, waitMs: 1, say: () => {}, fetch: bad }), /bad request/);
});

test("two machines with one hostname get two names; connecting again on one keeps its name", async () => {
  const asked: string[] = [];
  const srv = (async (u: string | URL | Request, init?: RequestInit) => {
    if (String(u).endsWith("/poll")) return Response.json({ key: "made-up-key" });
    asked.push(JSON.parse(String(init?.body)).machine);
    return Response.json({ link: "https://bitloops.test/signin/approve", code: "ABCDEFGH", secret: "made-up" });
  }) as typeof fetch;
  const run = (dir: string) => connect("https://bitloops.test", { dir, waitMs: 1, say: () => {}, fetch: srv, hostname: () => "laptop" });
  const a = join(mkdtempSync(join(tmpdir(), "connect-")), ".bitloops"), b = join(mkdtempSync(join(tmpdir(), "connect-")), ".bitloops");
  await run(a);
  await run(b);
  renameSync(join(a, "key"), join(a, "key.old")); // to connect again, the key is moved away
  await run(a);
  assert.ok(asked.every((m) => m.startsWith("laptop-")));
  assert.notEqual(asked[0], asked[1]);
  assert.equal(asked[2], asked[0]);
});

test("started through a linked folder, as macOS's temporary ones are, it runs", () => {
  const link = join(mkdtempSync(join(tmpdir(), "connect-")), "link");
  symlinkSync(import.meta.dirname, link);
  const r = spawnSync(process.execPath, [join(link, "connect.mjs")], { encoding: "utf8" }); // no address: it says how to use it
  assert.deepEqual([r.status, r.stderr], [1, "usage: node connect.mjs https://<server>\n"]);
});
