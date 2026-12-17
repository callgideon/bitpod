// The shared scrub corpus: the same file in bitpod hook/ and bitloops packages/ingress/src/.
// Every value is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { scrub, scrubLine, scrubText } from "./scrub.ts";

const line = (o: unknown) => JSON.stringify(o) + "\n";
// Every shape is made up. Each must go, plain and inside a JSON transcript line.
const SECRETS: Record<string, string> = {
  openai: "sk-proj-Abc123def456ghi789jkl012",
  stripe: "sk_live_51Habcdefghijklmnop",
  google: "AIzaSyA1b2c3d4e5f6g7h8i9j0kLmNoPqRsTuVw",
  hf: "hf_AbCdEfGhIjKlMnOpQrStUvWx",
  github_pat: "github_pat_11ABCDEFG0abcdefghij_klmnopqrstuvwxyz",
  ghp: "ghp_abcdefghijklmnopqrstuvwxyz0123",
  gitlab: "glpat-abcdefghij0123456789",
  slack: "xoxb-1234567890-abcdefghij",
  bitloops: "bl_prod_k7_s3cr3tv4lu3",
  capture_token: "blc_live_fedcba9876543210_Cap-_t0kwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww",
  bitloops_base64url: "bl_live_0123456789abcdef_Ab-_c-d_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",
  aws_id: "AKIAABCDEFGHIJKLMNOP",
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.abcdefghijklmnop",
};
const ASSIGNED: Record<string, [string, string]> = {
  bearer: ["Authorization: Bearer abcdefghijklmnop1234", "abcdefghijklmnop1234"],
  basic: ["Authorization: Basic dXNlcjpwYXNzd29yZDEyMw==", "dXNlcjpwYXNzd29yZDEyMw"],
  aws_secret: ["aws_secret_access_key = wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY", "wJalrXUtnFEMIK7MDENG"],
  db_password: ["DB_PASSWORD=hunter2hunter2", "hunter2hunter2"],
  client_secret: ["CLIENT_SECRET=cs_abcdef123456", "cs_abcdef123456"],
  auth_token: ["AUTH_TOKEN=at_abcdef123456", "at_abcdef123456"],
  token: ["TOKEN=tk_abcdef123456", "tk_abcdef123456"],
  spaced: ['password: "correct horse battery"', "correct horse"],
  pg_url: ["postgres://app:pgpass9876@db.local/x", "pgpass9876"],
  redis_url: ["redis://:redispass42@cache:6379", "redispass42"],
  pem: ["-----BEGIN RSA PRIVATE KEY-----\nMIIEabcdef\n-----END RSA PRIVATE KEY-----", "MIIEabcdef"],
  pem_cut: ["-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk", "b3BlbnNzaC1rZXk"],
  pgp: ["-----BEGIN PGP PRIVATE KEY BLOCK-----\nlQOYBGabc\n-----END PGP PRIVATE KEY BLOCK-----", "lQOYBGabc"],
};

test("each secret shape goes, plain, inside a JSON line, after an escaped newline, and as a named value", () => {
  const cases: [string, string, string][] = [
    ...Object.entries(SECRETS).map(([n, v]) => [n, v, v] as [string, string, string]),
    ...Object.entries(ASSIGNED).map(([n, [text, leak]]) => [n, text, leak] as [string, string, string]),
  ];
  for (const [name, text, leak] of cases) {
    assert.ok(!scrub(text).includes(leak), `${name}: plain`);
    for (const l of [line({ type: "tool_result", content: text }), line({ content: `ls\n${text}\nok` }), line({ message: { content: [{ type: "text", text: `see ${text}` }] } })])
      assert.ok(!scrubLine(l).includes(leak), `${name}: in ${l}`);
  }
  assert.equal(scrubLine(line({ password: "a b c d" })), line({ password: "[secret]" }), "a value under a secret's name goes whole");
  assert.equal(scrubLine("not json sk-proj-Abc123def456ghi789jkl012\n"), "not json [api key]\n");
  assert.equal(scrubLine(line({ text: "nothing here", n: 3 })), line({ text: "nothing here", n: 3 }), "clean lines are unchanged");
});

test("review of scrub 2, item 1: quotes escaped one more level, and JSON inside JSON inside the line", () => {
  const cmd = String.raw`curl -d "{\"password\": \"pw one two\"}" && export PASSWORD=\"pwtwo2222\"`;
  const out = scrubLine(line({ type: "tool_use", input: { command: cmd } }));
  assert.ok(!out.includes("pw one two") && !out.includes("pwtwo2222"), out);
  const nested = line({ content: JSON.stringify({ out: JSON.stringify({ db_password: "deepsecret99" }) }) });
  assert.ok(!scrubLine(nested).includes("deepsecret99"));
});

test("item 2: a name and its value as two fields", () => {
  const out = scrubLine(line({ env: [{ name: "DB_PASSWORD", value: "envpass123" }, { name: "PORT", value: "5432" }] }));
  assert.ok(!out.includes("envpass123") && out.includes("5432"), out);
});

test("item 3: plural names", () => {
  const out = scrubLine(line({ tokens: ["tok one", "tok two"], secrets: { a: "s one" }, passwords: "p one" }));
  for (const v of ["tok one", "tok two", "s one", "p one"]) assert.ok(!out.includes(v), `${v} in ${out}`);
});

test("item 4: command-line forms", () => {
  assert.ok(!scrub("mysql --password hunter2xyz -h db").includes("hunter2xyz"));
  assert.ok(!scrub("psql --api-key=k123456789").includes("k123456789"));
  assert.ok(!scrubLine(line({ headers: "Authorization: opaquevalue123456" })).includes("opaquevalue123456"));
  assert.equal(scrub("ls --color auto"), "ls --color auto");
});

test("item 5: a private key over several lines in a file that is not JSON lines", () => {
  const text = "notes\n-----BEGIN RSA PRIVATE KEY-----\nMIIEbody1\nMIIEbody2\n-----END RSA PRIVATE KEY-----\nend\n";
  const out = scrubText(text);
  assert.ok(!out.includes("MIIEbody1") && !out.includes("MIIEbody2") && out.startsWith("notes\n") && out.endsWith("end\n"), out);
});

test("item 6: a line with no secret passes byte for byte", () => {
  for (const l of ['{"n":9007199254740993,"f":1.0,"k":1,"k":2}\n', '{ "spaced" : "json" }\n', '{"text":"nothing here"}', "plain text line\n"])
    assert.equal(scrubLine(l), l);
  const t = '{"n":1.0}\n{"a":"b"}\n';
  assert.equal(scrubText(t), t);
});

test("review of scrub 3: a key given twice cannot hide a secret in the copy JSON.parse drops", () => {
  for (const l of ['{"a":"sk-proj-Abc123def456ghi789jkl012","a":"clean"}\n', '{"password":"pw one two","password":"x"}\n', '{"secrets":{"a":"hidden1"},"secrets":1}\n']) {
    const out = scrubLine(l);
    for (const leak of ["sk-proj-Abc123", "pw one two", "hidden1"]) assert.ok(!out.includes(leak), `${leak} in ${out}`);
  }
  assert.equal(scrubLine('{"usage":{"input_tokens":532,"output_tokens":12}}\n'), '{"usage":{"input_tokens":532,"output_tokens":12}}\n', "token counts are not secrets");
});

test("review of scrub 3: one line that is not JSON leaves the JSON lines' decode on", () => {
  const t = "a note, not json\n" + line({ content: "ls\nDB_PASSWORD=hunter2hunter2\nok" }) + line({ n: 1.0 }).replace("1", "1.0") + "-----BEGIN RSA PRIVATE KEY-----\nMIIEbody\n";
  const out = scrubText(t);
  assert.ok(!out.includes("hunter2") && !out.includes("MIIEbody"), out);
  assert.ok(out.startsWith("a note, not json\n") && out.includes('{"n":1.0}\n'), out);
});

test("review of scrub 4: a quoted CLI value, {key, val}, a number beside a secret's name, a comma early in the value", () => {
  assert.ok(!scrub("mysql --password 'pw one two' -h db").includes("pw one"));
  const pair = scrubLine(line({ key: "DB_PASSWORD", val: "envpw12345" }));
  assert.ok(!pair.includes("envpw12345"), pair);
  const num = scrubLine(line({ pin: 1, password: 123456 }));
  assert.ok(!num.includes("123456"), num);
  assert.ok(!scrub("PASSWORD=ab,cdefgh next").includes("ab,cdefgh"));
});

test("counts are not secrets: max_tokens=4096 and tokens: 1234 pass unchanged", () => {
  for (const t of ["max_tokens=4096", "tokens: 1234", "--max-tokens 512"]) assert.equal(scrub(t), t);
  // a nested value is no secret itself (bitloops 2651): its strings are scrubbed in their turn
  const nested = JSON.stringify({ token: { id: "dc271e722ace48bf", kept: "shown once" }, secrets: ["a"] });
  assert.equal(scrub(nested), nested);
  assert.equal(scrub('{"token":{"value":"sk-' + 'a'.repeat(40) + '"}}').includes("sk-a"), false, "a key inside it still goes");
  // JSON text, as a tool's answer: the comma after a count is not part of a secret (bitloops board 25358); any other name still goes
  const usage = JSON.stringify({ total: { requests: 2, input_tokens: 532, cached_tokens: 0, output_tokens: 12 } }, null, 2);
  assert.equal(scrub(usage), usage);
  assert.equal(scrub('{\n  "password": 1234,\n  "n": 1\n}'), '{\n  "password": [secret]\n  "n": 1\n}');
  assert.equal(scrubLine(line({ usage: { input_tokens: 532 }, max_tokens: 4096 })), line({ usage: { input_tokens: 532 }, max_tokens: 4096 }));
});

test("linear time: 1 MiB unbroken runs with - or . scrub in about 4 times the time of 256 KiB", () => {
  // Measured against itself in the same run, so a loaded machine slows both sizes alike: a linear scan takes about
  // 4 times as long at 4 times the size, a quadratic one about 16. The best of three of each takes out a stall.
  const runs: ((f: number) => string)[] = [
    (f) => { let s = ""; for (let k = Math.round(1400 * Math.sqrt(f)); k >= 1; k--) s += "pwd=" + "\\".repeat(k) + '"'; return s; },
    (f) => "ab-".repeat(350_000 * f),
    (f) => Buffer.alloc(786_432 * f, 7).toString("base64url").replace(/(.{40})/g, "$1-."),
    (f) => "a.".repeat(524_288 * f),
  ];
  const time = (r: string) => Math.min(...[0, 1, 2].map(() => { const t0 = performance.now(); scrubText(line({ out: r }) + r + "\n"); return performance.now() - t0; }));
  for (const run of runs) {
    const [small, big] = [time(run(0.25)), time(run(1))];
    assert.ok(big < 8 * small + 20, `${run(1).slice(0, 6)}: 1 MiB ${Math.round(big)} ms, 256 KiB ${Math.round(small)} ms`);
  }
});

test("a key given twice: every value after a secret's name goes", () => {
  for (const l of ['{"name":"DB_PASSWORD","value":"Xq7pw2","name":"x"}', '{"t":{"name":"DB_PASSWORD","value":"Xq7pw2"},"t":1}', '{"password":123456789,"password":""}']) {
    const out = scrubLine(l);
    assert.ok(!/Xq7pw2|123456789/.test(out), out);
    JSON.parse(out);
  }
});

test("under a secret's name any non-empty value goes; untouched bytes stay as written", () => {
  assert.equal(scrubLine('{"password":"Zq7"}'), '{"password":"[secret]"}');
  assert.equal(scrubLine('{"n":1.0,"big":12345678901234567890,"password":"Zq7","p":""}'), '{"n":1.0,"big":12345678901234567890,"password":"[secret]","p":""}');
  assert.ok(!scrub("PASSWORD=[Xq7pw2").includes("Xq7pw2"));
});

test("a key given twice: the name-and-value rule and the inner JSON still apply", () => {
  for (const l of ['{"value":"Xq7pw2","name":"DB_PASSWORD","name":"x"}', '{"env":[{"value":"Xq7pw2","name":"DB_PASSWORD"}],"b":1,"b":2}',
    '{"t":"[{\\"name\\":\\"DB_PASSWORD\\",\\"value\\":\\"Xq7pw2\\"}]","t":1}']) {
    const out = scrubLine(l);
    assert.ok(!out.includes("Xq7pw2"), out);
    JSON.parse(out);
  }
});

test("a cut-off line scrubbed as text: a quoted value with no closing quote goes to the line's end", () => {
  assert.ok(!scrubText('{"ok":1}\n{"password":"Xq7pw2').includes("Xq7pw2"));
});

test("scrub 8: a quoted value of any length goes whole; an escaped quote inside it does not end it; deep nesting is dropped", () => {
  const long = "a".repeat(5000) + "Xq7tail";
  assert.ok(!scrub(`PASSWORD="${long}" next`).includes("Xq7tail"));
  assert.equal(scrub(`PASSWORD="${long}" next`), 'PASSWORD="[secret]" next');
  assert.equal(scrub('password="ab\\"Xq7cd" next'), 'password="[secret]" next');
  assert.equal(scrub('{\\"password\\": \\"ab\\\\\\"Xq7cd\\"} next'), '{\\"password\\": \\"[secret]\\"} next');
  const deep = "[".repeat(5000) + '{"password":"Xq7deep"}' + "]".repeat(5000);
  const out = scrubLine(deep);
  assert.ok(!out.includes("Xq7deep"));
  JSON.parse(out);
});

test("a bitloops key whose base64url secret holds - and _ goes whole, not up to its first - or _", () => {
  const out = scrub("key bl_live_0123456789abcdef_Ab-_c-d_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz end");
  assert.equal(out, "key [bitloops key] end");
});

test("a bitloops key glued after a letter or _ goes too (loops-kb on scrub 9)", () => {
  for (const pre of ["token_", "x", "KEY="]) assert.ok(!scrub(`${pre}bl_live_0123456789abcdef_Ab-_c-d_zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz end`).includes("Ab-_c-d_"), pre);
});

test("a capture token (blc_, data-sync draft 37) goes whole, - and _ included, glued or not", () => {
  for (const pre of ["", "x", "token_", "Authorization: Bearer "]) assert.ok(!scrub(`${pre}blc_live_fedcba9876543210_Cap-_t0kwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww end`).includes("Cap-_t0k"), pre);
});

test("the shared fixtures (loops-sys 34415), the same file beside bitloops' copy: each case gives its own out", async () => {
  const { readFileSync } = await import("node:fs");
  const { cases } = JSON.parse(readFileSync(new URL("./scrub.fixtures.json", import.meta.url), "utf8")) as { cases: { name: string; in: string; out: string }[] };
  assert.ok(cases.length >= 8);
  for (const c of cases) assert.equal(scrub(c.in), c.out, c.name);
});
