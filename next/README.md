# bitloops-next (S4-L-T15)

A second plugin in this repository, for bitloops on the bit platform. **Not for use yet:** it needs S1's `bit` CLI
(`bit login`, `bit auth header`, `bit secrets claim`) and the hosted bit MCP server, which have not shipped. Install the
`bitloops` plugin (the repository's root) until then. Nothing here changes what that plugin installs.

| Part | What it is | Stub until S1 ships |
|---|---|---|
| `.claude-plugin/plugin.json` | the server `bit` at `${BIT_MCP_URL}`, its header from `bit auth header`; the Stop hook | `BIT_MCP_URL` has no value yet |
| `skills/bitloops/SKILL.md` | the skill with `bit login`, person acts by `bit approve`, the new tool names | |
| `hook/` | a copy of `hook/hook.ts` and `hook/scrub.ts` (a plugin may not reach outside its folder), run with `BITLOOPS_AUTH=bit` | with no `bit` on the machine, the hook reads `~/.bitloops/key` as today (`bitAuth`) |
| `tools.json` | old tool name to new, from bitlabs' catalogue-v4 (`mcp_tool` by `aliases`) | |
| `steps.mjs` | the step texts with the new names, written at release for this profile | |

`check.test.ts` keeps `hook/` equal to the root's, and every tool a step names in `tools.json`.

Two old names map to several new tools; the pick: `job_status` to `bit_operations_get` (one job's state, as the steps
use it), `status` to `bit_workspaces_onboarding` (the steps' next-step answer). `org_join` has no MCP tool (a person
joins on the page), so a step lists no tool for it.

The marketplace (`.claude-plugin/marketplace.json`) lists both plugins.
