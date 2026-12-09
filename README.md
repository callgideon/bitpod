# bitpod

The open template for a bitloops workspace: the skill file, the hook, the capture sender, the public step texts and FORMATS.md. Apache-2.0 (`LICENSE`).

## Getting started

Open the bitloops Start page (`/start` on the server's address) and paste its one sentence into your coding agent. The agent fetches the skill file (`profile/skills/bitloops/SKILL.md`, served with the server's address filled in), checks and runs `auth/connect.mjs` so you can approve this machine in a browser, adds the server and the hook, and then follows the steps `status` gives. Node 22.18 or later is needed: the hook runs TypeScript as it is.

## Installing on Claude Code

This repository is also the bitloops plugin for Claude Code (`.claude-plugin/plugin.json`): it carries the skill file (`profile/skills/bitloops/SKILL.md`), the server entry, which reads the key from `~/.bitloops/key` at connect time, and the Stop hook (`hook/`). `${BITLOOPS_SERVER}` is filled in when a release serves the files. Installing it as a plugin needs a marketplace entry, which this repository does not have yet; until then use the Start page above. Codex and other hosts use the bare skill file; `auth/README.md` says what each host needs.
