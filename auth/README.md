# Signing in, per host

The key lives in one file, `~/.bitloops/key`, readable by its person only: `connect.mjs` (below) makes the folder with mode 700 and the file with mode 600, and never overwrites a key that is there. The key never passes through the chat. (`key_setup`, a tool for a one-time link, is not usable yet.)

| Host | How the key reaches the server |
|---|---|
| Claude Code | The plugin's server entry reads the file at connect time (`headersHelper`). With no file it sends no `Authorization` header, so the host's own browser sign-in can start. |
| Codex | Codex takes a bearer token only from an environment variable. Add one alias to the shell profile, so only Codex gets the key and no other program started from a terminal sees it: `alias codex='BITLOOPS_KEY="$(cat ~/.bitloops/key)" codex'`. Open a new terminal after it. Codex also needs tool approval set for the bitloops server, or every call asks, and the person must trust the hook with `/hooks`; a changed hook asks again after each update. |

**The first key on a machine:** `node auth/connect.mjs <the server's address>`. It prints a link and a code, waits for your yes in the browser, and saves the key and the hook's address in `~/.bitloops/`. It never prints the key and never overwrites one.

The server's address is filled in when a release serves these files, and only an https address is accepted (`fill.ts`), since the key goes to it as a bearer token.
