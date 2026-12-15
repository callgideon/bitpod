# The upload hook

Sends the chat of a bitloops session to bitloops after each turn, scrubbed on this machine. It reads only transcripts that show a bitloops session id (`ses_…`), keeps a cursor per chat in `~/.bitloops/cursors/`, and moves it only once ingest holds the piece. As a result each piece lands once and the offsets have no gaps. It never fails a turn: errors are one printed line, and the exit code is always 0.

Files in `~/.bitloops/` (or `BITLOOPS_DIR`): `key` (from `node auth/connect.mjs <server>`), `config.json` (`{"ingest": "<address>", "machine": "<this install's name>"}`, or set `BITLOOPS_INGEST`), `salt` (made once; the chat id is a keyed hash of the host's session id, which never leaves the machine), `cursors/`.

Install, per host (from the host test, bitloops unit U1):

| Host | Where | Entry |
|---|---|---|
| Claude Code | `.claude/settings.json` or `~/.claude/settings.json` | `{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node <path>/hook/hook.ts"}]}]}}`; an agent may add it, and it loads in the same session |
| Codex | `~/.codex/hooks.json` | the same shape; Codex runs it only after the person trusts it with `/hooks`, and again after any change to it |

Ingest answers each upload with one of four words: `ok`; `upgrade_available` (one line printed, carry on); `too_old` (one line, stop); `disabled`. When ingest says the key is near its end, the hook renews it with the old key and swaps the file in one step.

Test: `npm run check` at the top.

## What is sent, and what is not

- A chat is sent **from its start** once a bitloops session id (`ses_` and 16 to 40 letters and digits, at least one a digit) shows in it, so turns from before bitloops was used in that chat go too.
- Each transcript line is scrubbed on this machine before it leaves: the line is decoded and each string value is scrubbed, and a value under a secret's name (password, token, api key, ...) goes whole. The shapes are in `scrub.ts`; `SCRUB_VERSION` goes with every upload.
- The host's own session id never leaves: it is replaced in the text by the chat id, a keyed hash made with a secret kept on this machine.
- Paths are sent as they are, home directories and user names included.
- A single line longer than one piece (4 MiB) is not sent; a placeholder with its length goes in its place, and the hook prints one line saying so.
