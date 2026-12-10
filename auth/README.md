# Signing in, per host

The key lives in one file, `~/.bitloops/key`, readable by its person only: `connect.mjs` (below) makes the folder with mode 700 and the file with mode 600, and never overwrites a key that is there. The key never passes through the chat. (`key_setup`, a tool for a one-time link, is not usable yet.)

| Host | How the key reaches the server |
|---|---|
| Claude Code | The plugin's server entry reads the file at connect time (`headersHelper`). With no file it sends no `Authorization` header, so the host's own browser sign-in can start. |
| Codex | Codex takes a bearer token only from an environment variable. Add one alias to the shell profile, so only Codex gets the key and no other program started from a terminal sees it: `alias codex='BITLOOPS_KEY="$(cat ~/.bitloops/key)" codex'`. Open a new terminal after it. Codex also needs tool approval set for the bitloops server, or every call asks, and the person must trust the hook with `/hooks`; a changed hook asks again after each update. |

**The first key on a machine:** `node auth/connect.mjs <the server's address>`. It prints a link and a code, waits for your yes in the browser, and saves the key and the hook's address in `~/.bitloops/`. It never prints the key and never overwrites one.

The server's address is filled in when a release serves these files, and only an https address is accepted (`fill.ts`), since the key goes to it as a bearer token.

## The CLI, for an agent with no browser

`node auth/bitloops.mjs <command>` does everything above and the tools themselves, with JSON on stdout. On a failure it prints `{"error", "next"}` and exits 1; `next` says what to do now.

| Command | What it does |
|---|---|
| `login --email E [--server U]` | Signs in with the password from `BITLOOPS_PASSWORD` or stdin (never the command line), pairs this machine through `connect.mjs` and approves its own code. Same key rules as above. |
| `login --key-file F` | Saves a key you already have, after the server says it knows it. |
| `approve <code> [--email E]` | Says yes to another machine's code: with this machine's key through `pair_approve`, else with the password. |
| `status` | This machine's state and the `status` tool; keeps the session id in `~/.bitloops/session`. |
| `tools` | The tools this key may call. |
| `call <tool> --json '{...}'` | Calls a tool with the kept session, or `--session` / `BITLOOPS_SESSION`. |

A login pairs as host `cli`. Per the loops-sys ruling (22029) the server lets such a session skip the chat lock only when a password login made it. Until the server does that, tools other than `status` wait for the chat, which only the hook sends; inside a hooked session, pass its id with `--session`.

Only an https address is accepted (or localhost), since the password and the key go to it. `--json` puts a tool's arguments on the command line, where other programs on the machine can read them: never put a secret (a provider key, a connection string) there.
