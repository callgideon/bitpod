# @bitpod/capture

The capture for a product that calls its model directly or through its own proxy. Each finished call becomes one `request` line, handed to the sender, which spools it on your own disk and ships it.

- **Snippet**: `wrapFetch(fetch, { spool, meta })` wraps the `fetch` your model client takes. It returns the provider's own response as soon as its headers arrive and reads a copy of the body on the side.
- **Proxy hook**: `captureExchange(spool, exchange)`, called by your proxy after it has sent the reply.

It fails open: nothing runs before the reply has gone back, nothing throws into your code, a failure is only counted. No dependencies; Node 22.18 or later. Test: `npm test` in this folder.
