---
id: data/setup-shadow
was: []
title: Copy every live request as it happens
needs: [account/project]
tools: [capture_add, status, step_close]
inputs: [project]
outputs: [day]
optional: false
human: []
spends: false
settings: [traffic.capture.spool_bytes]
---
## Goal

Every request the product sends its model is copied as it happens, with no change to the request and no wait added to it, and the copy is counted: on our gateway against the gateway's own count of requests served, which proves it complete; elsewhere against the sender's own count, which is not proof unless the provider's count is given.

## Ask the person

On our gateway: nothing; the capture is ours and needs no install.

Elsewhere, one question: "Do your model calls go through a proxy of your own, or straight from your code?"

## Do

On our gateway:

1. Check with `status` that the capture is running and that each day's lines held equal the gateway's count of requests served.
2. Tell the person their traffic is copied in full and where they see the counts per hour.
3. Call `step_close` once `status` shows lines held equal requests served on the run of full days in a row it asks for, with the old and the new capture both running.

Elsewhere, when `status` offers this step (after a pull has finished, it comes once the first diagnosis is out):

1. Say why: without it the dashboard rests on pulls, and only a capture shows that no request is missing.
2. Call `capture_add` with the way in: the hook for their proxy if they run one, else the snippet at the places their code calls the model. Show what to install, pinned to the exact version, and how to wire it.
3. Give the person the link it returns for the token. The token is append-only and goes through that page, never this chat.
4. Explain what it does on their side: after each reply has gone back, a line is written to a spool on their own disk and shipped from there, so a failure of ours never touches a request, and the spool is capped at `traffic.capture.spool_bytes`, so it never fills their disk.
5. Check with `status` until one full day of lines held equals the sender's own count, then call `step_close`.

A workspace whose model calls are only pulled from its own database (a `data_source` with its first pull done) needs no capture to go on: its first pulled day, built, gives this step's `day`. Call `step_close` once `status` counts one day built for that data source; the capture is offered later, by `status`, as above.

## Done when

With a pull: one pulled day built (`status` counts it for its data source). On our gateway, lines held equal requests served on the run of full days in a row `status` asks for, with both captures running. Elsewhere, one full day of lines held equals the sender's own count; the page says "not proven" unless the provider's count is given.

## Never

- Ask for, accept or repeat the token in the chat.
- Wire the capture into the request path, so that it runs before the reply goes back or can fail a request.
- Change the version the install pins.
- Offer this step before `status` does.
