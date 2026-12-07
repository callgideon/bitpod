# The capture sender

Copies every request a product makes to its model, after the reply has gone back, into a spool on the sender's own disk, and ships it to bitloops' ingest in batches. Nothing is lost but lines past the spool cap (counted) or a lost disk.

The head of `sender.ts` states the four-step contract, so a gateway in any language can write the spool itself and run this shipper beside it. `raw-key.ts` is the key layout ingest accepts.

| Setting | What |
|---|---|
| `batchSeconds` | cut a batch at least this often; the shipper's pass runs on the same beat |
| `batchBytes` | cut a batch at this size |
| `spoolBytes` | the cap; past it a line is not taken and is counted |

`requestLine()` reads the request as sent from `request_body` (the pack's name) and makes `prompt_id` (hash of the exact system prompt) and `tools_id` (hash of the tool definitions, keys in a fixed order) and flags each missing required field as `missing:<field>`; the gateway supplies the rest of the `request` line.

The heartbeat reports, per writer: spool bytes, lines seen, not taken, failed, and batches stuck (refused by ingest, kept and retried).

Test: `npm run check` at the top (Node 22.18 or later).
