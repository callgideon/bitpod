# bitpod

The open template for a bitloops workspace: the skill file, the hook, the capture sender, the public step texts and FORMATS.md. Private until the owner opens it.

## Installing on Claude Code

This repository is also the bitloops plugin for Claude Code (`.claude-plugin/plugin.json`): it carries the skill file (`profile/skills/bitloops/SKILL.md`), the server entry, which reads the key from `~/.bitloops/key` at connect time, and the Stop hook (`hook/`). `${BITLOOPS_SERVER}` is filled in when a release serves the files. Codex and other hosts use the bare skill file; `auth/README.md` says what each host needs.
