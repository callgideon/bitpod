import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renameStep, renameSteps, TOOLS } from "./steps.mjs";

const root = join(import.meta.dirname, "..");

test("bitloops-next: its hook is the root's, byte for byte (a plugin may not reach outside its folder)", () => {
  for (const f of ["hook.ts", "scrub.ts"]) assert.equal(readFileSync(join(root, "next/hook", f), "utf8"), readFileSync(join(root, "hook", f), "utf8"), `next/hook/${f}: copy hook/${f} again`);
});

test("bitloops-next: every step's tools are renamed from tools.json, none guessed; the root plugin is unchanged and listed first", () => {
  const out = mkdtempSync(join(tmpdir(), "steps-"));
  const n = renameSteps(join(root, "profile/steps"), out);
  assert.ok(n > 0);
  const old = Object.keys(TOOLS);
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
  for (const f of walk(out).filter((p) => p.endsWith(".md"))) {
    const tools = /^tools:\s*\[([^\]]*)\]/m.exec(readFileSync(f, "utf8"))?.[1]?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
    for (const t of tools) assert.ok(!old.includes(t) && /^(loops|bit)_[a-z_]+$/.test(t), `${f}: ${t}`);
  }
  assert.match(renameStep("---\ntools: [status, judge_run, org_join]\n---\nCall `judge_run`, then `org_join`.\n"),
    /tools: \[bit_workspaces_onboarding, loops_judges_run\]\n---\nCall `loops_judges_run`, then org_join \(on the page, by the person\)\./);
  assert.throws(() => renameStep("tools: [made_up_tool]"), /no new name for tool made_up_tool/);
  const m = JSON.parse(readFileSync(join(root, ".claude-plugin/marketplace.json"), "utf8"));
  assert.deepEqual(m.plugins.map((p: { name: string; source: string }) => [p.name, p.source]), [["bitloops", "./"], ["bitloops-next", "./next"]]);
  assert.equal(JSON.parse(readFileSync(join(root, ".claude-plugin/plugin.json"), "utf8")).name, "bitloops");
  const next = JSON.parse(readFileSync(join(root, "next/.claude-plugin/plugin.json"), "utf8"));
  assert.deepEqual([next.name, next.mcpServers.bit.headersHelper], ["bitloops-next", "bit auth header"]);
  assert.match(next.hooks.Stop[0].hooks[0].command, /^BITLOOPS_AUTH=bit node "\$\{CLAUDE_PLUGIN_ROOT\}\/hook\/hook\.ts"$/);
});

test("bitloops-next's skill names only new tools", () => {
  const t = readFileSync(join(root, "next/skills/bitloops/SKILL.md"), "utf8");
  for (const [, w] of t.matchAll(/`([a-z]+_[a-z_]+|status)`/g)) assert.ok(!Object.hasOwn(TOOLS, w!) && /^(loops|bit)_/.test(w!) || ["skill_version", "package_version", "hook_version", "host_version", "person_actor_required"].includes(w!), w);
});
