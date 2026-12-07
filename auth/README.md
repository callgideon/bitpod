# Signing in, per host

The key lives in one file, `~/.bitloops/key`, readable by its person only. `key_setup` gives a one-time link and one command that saves it there. It never passes through the chat.

| Host | How the key reaches the server |
|---|---|
| Claude Code | The plugin's server entry reads the file at connect time (`headersHelper`). Nothing else to do. |
| Codex | Codex takes a bearer token only from an environment variable. The `key_setup` command adds one line to the shell profile: `export BITLOOPS_KEY="$(cat ~/.bitloops/key)"`. Open a new terminal after it. Codex also needs tool approval set for the bitloops server, or every call asks, and the person must trust the hook once with `/hooks`. |

If a host's own sign-in fails, `key_setup` falls back to a pairing code: one command prints a sign-in link and a code, and waits.
