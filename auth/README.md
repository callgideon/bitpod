# Signing in, per host

The key lives in one file, `~/.bitloops/key`, readable by its person only: the `key_setup` command makes the folder with mode 700 and the file with mode 600, and refuses to overwrite a file another user owns. `key_setup` gives a one-time link and one command that saves it there. It never passes through the chat.

| Host | How the key reaches the server |
|---|---|
| Claude Code | The plugin's server entry reads the file at connect time (`headersHelper`). With no file it sends no `Authorization` header, so the host's own browser sign-in can start. |
| Codex | Codex takes a bearer token only from an environment variable. The `key_setup` command adds one alias to the shell profile, so only Codex gets the key and no other program started from a terminal sees it: `alias codex='BITLOOPS_KEY="$(cat ~/.bitloops/key)" codex'`. Open a new terminal after it. Codex also needs tool approval set for the bitloops server, or every call asks, and the person must trust the hook with `/hooks`; a changed hook asks again after each update. |

**The first key on a machine:** `node auth/connect.mjs <the server's address>`. It prints a link and a code, waits for your yes in the browser, and saves the key and the hook's address in `~/.bitloops/`. It never prints the key and never overwrites one.

If a host's own sign-in fails, `key_setup` falls back to a pairing code: one command prints a sign-in link and a code, and waits.

The server's address is filled in when a release serves these files, and only an https address is accepted (`fill.ts`), since the key goes to it as a bearer token.
