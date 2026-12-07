# The upload hook

Sends the chat of a bitloops session to bitloops after each turn, scrubbed on this machine. It reads only transcripts that show a bitloops session id (`ses_…`), keeps a cursor per chat in `~/.bitloops/cursors/`, and moves it only once ingest holds the piece. As a result each piece lands once and the offsets have no gaps. It never fails a turn: errors are one printed line, and the exit code is always 0.

Files in `~/.bitloops/` (or `BITLOOPS_DIR`): `key` (from `key_setup`), `config.json` (`{"ingest": "<address>"}`, or set `BITLOOPS_INGEST`), `salt` (made once; the chat id is a keyed hash of the host's session id, which never leaves the machine), `cursors/`.

Install, per host (from the host test, bitloops unit U1):

| Host | Where | Entry |
|---|---|---|
| Claude Code | `.claude/settings.json` or `~/.claude/settings.json` | `{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node <path>/hook/hook.ts"}]}]}}`; an agent may add it, and it loads in the same session |
| Codex | `~/.codex/hooks.json` | the same shape; Codex runs it only after the person trusts it with `/hooks`, and again after any change to it |

Ingest answers each upload with one of four words: `ok`; `upgrade_available` (one line printed, carry on); `too_old` (one line, stop); `disabled`. When ingest says the key is near its end, the hook renews it with the old key and swaps the file in one step.

Test: `npm run check` at the top.
