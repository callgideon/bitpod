// U11's check of the template parts it owns: the skill file carries no logic,
// number, address or secret; it names only the core's tools; the Claude Code
// package points at real files. The address is one placeholder,
// ${BITLOOPS_SERVER}, filled in when a release serves the files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const OWNED = ["profile/skills/bitloops/SKILL.md", "AGENTS.md", "auth/README.md", "profile/profile.md", "profile/agent.md", ".claude-plugin/plugin.json",
  ...readdirSync("profile/tools").map((f) => `profile/tools/${f}`)];
const read = (f: string) => readFileSync(f, "utf8");
const SECRET = [/\bbl_[A-Za-z0-9]+_[A-Za-z0-9]+_[A-Za-z0-9]+\b/, /\bBearer\s+[A-Za-z0-9._~+/-]{12,}/, /\b(?:sk|pk)-[A-Za-z0-9_-]{16,}/, /-----BEGIN [A-Z ]*PRIVATE KEY/, /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/];

test("no address of ours and no secret in the template's own files", () => {
  for (const f of OWNED) {
    const t = read(f);
    // the template's own public repository is named where the skill says to clone it (skill 0.1.6); no other address
    assert.ok(!/\bhttps?:\/\//.test(t.replaceAll(/https:\/\/github\.com\/callgideon\/bitpod(?:\.git)?(?![\w./-])/g, "")), `${f}: an address; use \${BITLOOPS_SERVER}`);
    for (const re of SECRET) assert.ok(!re.test(t), `${f}: ${re}`);
  }
});

test("the skill file: name and description only in its header; no number; names only core tools", () => {
  const t = read("profile/skills/bitloops/SKILL.md");
  const head = /^---\n([\s\S]*?)\n---\n/.exec(t)?.[1] ?? "";
  assert.deepEqual(head.split("\n").map((l) => l.split(":")[0]), ["name", "description", "version"]);
  assert.match(head, /\nversion: \d+\.\d+\.\d+$/);
  // twice: Claude Code shows its agent the body and not the header
  const version = /\nversion: (.*)$/.exec(head)![1]!;
  assert.ok(t.includes(`This file is version ${version}.`), "the body's version is not the header's");
  // and the hash of the script it has the agent run
  const hash = createHash("sha256").update(readFileSync("auth/connect.mjs")).digest("hex");
  assert.ok(t.includes(`must be \`${hash}\``), `the script's hash is now ${hash}`);
  // the hook's copy is pinned: a full commit, and the hash of hook/hook.ts at it (checked where the clone holds that commit; CI's is shallow)
  const commit = / checkout ([0-9a-f]{40})`/.exec(t)?.[1] ?? "", hookHash = /hook\/hook\.ts` with [^\n]*?must be `([0-9a-f]{64})`/.exec(t)?.[1] ?? "";
  assert.ok(commit && hookHash, "the clone line names no commit, or no hash for the hook");
  const at = spawnSync("git", ["show", `${commit}:hook/hook.ts`]);
  if (at.status === 0) assert.equal(createHash("sha256").update(at.stdout).digest("hex"), hookHash, "the hook's hash is not of the commit named");
  assert.ok(!/[0-9]/.test([version, hash, commit, hookHash, "SHA-256", "sha256sum", "shasum -a 256"].reduce((x, y) => x.replaceAll(y, ""), t)), "another number in the skill file");
  const tools = new Set([...read("profile/tools/core.md").matchAll(/`([a-z_]+)`/g)].map((m) => m[1]));
  for (const [, w] of t.matchAll(/`([a-z]+_[a-z_]+|status)`/g)) assert.ok(tools.has(w), `${w} is not a core tool`);
});

test("the skill file stands alone: it sends nobody to another document of this repository", () => {
  assert.doesNotMatch(read("profile/skills/bitloops/SKILL.md"), /[\w/-]+\.md\b/);
});

test("the Claude Code package: the skill, the server entry with the key read from its file, the hook", () => {
  const p = JSON.parse(read(".claude-plugin/plugin.json"));
  assert.ok(existsSync(`${p.skills}bitloops/SKILL.md`));
  assert.equal(p.mcpServers.bitloops.url, "${BITLOOPS_SERVER}");
  assert.match(p.mcpServers.bitloops.headersHelper, /\.bitloops\/key/);
  assert.match(p.hooks.Stop[0].hooks[0].command, /hook\/hook\.ts/);
});

test("the key helper sends no header without a key file, and the key with one", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const helper = JSON.parse(read(".claude-plugin/plugin.json")).mcpServers.bitloops.headersHelper as string;
  const home = mkdtempSync(join(tmpdir(), "u11-"));
  const run = () => JSON.parse(execFileSync("sh", ["-c", helper], { env: { HOME: home, PATH: process.env.PATH } }).toString());
  assert.deepEqual(run(), {});
  mkdirSync(join(home, ".bitloops"));
  writeFileSync(join(home, ".bitloops", "key"), "bl_test_k1_madeup");
  assert.deepEqual(run(), { Authorization: "Bearer bl_test_k1_madeup" });
});

test("fill: the address goes in only if it is https", async () => {
  const { fillServer } = await import("./fill.ts");
  assert.equal(fillServer("at ${BITLOOPS_SERVER}/mcp", "https://example.test/"), "at https://example.test/mcp");
  assert.equal(fillServer("${BITLOOPS_ORIGIN}/start", "https://example.test/mcp"), "https://example.test/start");
  for (const bad of ["http://example.test", "https://u:p@example.test", "ftp://x"]) assert.throws(() => fillServer("x", bad), bad);
});
