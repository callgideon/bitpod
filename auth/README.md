# Signing in, per host

The key lives in one file, `~/.bitloops/key`, readable by its person only: `connect.mjs` (below) makes the folder with mode 700 and the file with mode 600, and never overwrites a key that is there. The key never passes through the chat. (`key_setup`, a tool for a one-time link, is not usable yet.)

| Host | How the key reaches the server |
|---|---|
| Claude Code | The plugin's server entry reads the file at connect time (`headersHelper`). With no file it sends no `Authorization` header, so the host's own browser sign-in can start. |
| Codex | Codex takes a bearer token only from an environment variable. Add one alias to the shell profile, so only Codex gets the key and no other program started from a terminal sees it: `alias codex='BITLOOPS_KEY="$(cat ~/.bitloops/key)" codex'`. Open a new terminal after it. Codex also needs tool approval set for the bitloops server, or every call asks, and the person must trust the hook with `/hooks`; a changed hook asks again after each update. |

**The first key on a machine:** `node auth/connect.mjs <the server's address>`. It prints a link and a code, waits for your yes in the browser, and saves the key and the hook's address in `~/.bitloops/`. It never prints the key and never overwrites one.

The server's address is filled in when a release serves these files, and only an https address is accepted (`fill.ts`), since the key goes to it as a bearer token.

## The CLI, for an agent with no browser

`node auth/bitloops.mjs <command>` runs the platform with JSON on stdout. On a failure it prints `{"error", "next"}` and exits 1; `next` says what to do now.

| Command | What it does |
|---|---|
| `login --email E [--server U]` | The agent's own login, never the person: `POST /signin/cli` with the password from `BITLOOPS_PASSWORD` or stdin (never the command line). Saves this machine's key (0600, never overwritten) and a `cli` session, the one session kind that skips the chat lock. |
| `login --device [--server U]` | The person's own session (L-T7a): `POST /signin/cli/device` prints one line with a link and a code; the person approves the code on `/signin/approve`, signed in within 15 minutes, and the pairing poll (every 2 s) gives the key and a session kept in `person-session` (0600), good for 8 hours. The code is good for 10 minutes, once. |
| `login --key-file F` | Saves a key you already have, after the server says it knows it. No `cli` session: tools wait on the chat lock. |
| `approve <code>` | `pair_approve` under the person's session from `login --device`: says yes to another machine's code. A key, or an email-and-password login, cannot approve. |
| `status` | This machine's state and the `status` tool, on the login's session. |
| `tools` | The tools this key may call. |
| `call <tool> --json '{...}'` | Calls a tool on the login's session, or `--session` / `BITLOOPS_SESSION`; `--person` uses the person's session, for a person's own acts only. |
| `secret set --ws W --source NAME` | A data source's connection, read from stdin only (16 KB at most), sent to `/mcp/secret` under the login's session. Never printed. |

Only an https address is accepted (or localhost), since the password and the key go to it. `--json` puts a tool's arguments on the command line, where other programs on the machine can read them: never put a secret (a provider key, a connection string) there.
