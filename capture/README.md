# @cambria-labs/capture

The capture for a product that calls its model directly or through its own proxy. Each finished call is turned into the fields of one `request` line (FORMATS.md names: `request_body`, `reply` or `error`, times, tokens) and handed to the sender (`sender/`), which completes the line with `prompt_id`, `tools_id` and its flags, spools it on your own disk and ships it.

- **Snippet**: `wrapFetch(fetch, { spool, meta })` wraps the `fetch` your model client takes. It returns the provider's own response as soon as its headers arrive and reads a copy of the body on the side.
- **Proxy hook**: `captureExchange(spool, exchange)`, called by your proxy after it has sent the reply.

It fails open: nothing runs before the reply has gone back, nothing throws into your code, a failure is only counted. No dependencies; Node 22.18 or later. Test: `npm test` in this folder. Build: `npm run build` (to `dist/`, `.js` and `.d.ts`; `npm pack` builds first). A tag `capture-v<version>` attaches the packed `.tgz` to a GitHub release of this repository.

One package: `@cambria-labs/capture` also exports `Sender` and `startShipper` from `sender/`, so the customer installs one thing.
