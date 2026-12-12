# The capture sender

Copies every request a product makes to its model, after the reply has gone back, into a spool on the sender's own disk, and ships it to bitloops' ingest in batches. Nothing is lost but lines past the spool cap (counted) or a lost disk.

The head of `sender.ts` states the four-step contract, so a gateway in any language can write the spool itself and run this shipper beside it. `raw-key.ts` is the key layout ingest accepts.

| Setting | What |
|---|---|
| `batchSeconds` | cut a batch at least this often; the shipper's pass runs on the same beat |
| `batchBytes` | cut a batch before it passes this size; never over 8,000,000 (`MAX_BATCH_BYTES`), so it fits the smallest limit ingest may have. One line larger than that is a batch of its own |
| `spoolBytes` | the cap; past it a line is not taken and is counted |

`requestLine()` reads the request as sent from `request_body` (the pack's name) and makes `prompt_id` (hash of the system prompt's text) and `tools_id` (hash of the tool definitions, keys in a fixed order) and flags each missing required field as `missing:<field>`; the gateway supplies the rest of the `request` line.

The heartbeat reports, per writer: spool bytes, lines seen, not taken, failed, and batches stuck (refused by ingest, kept and retried).

Test: `npm run check` at the top (Node 22.18 or later).

`requestLine()` is the one builder of a `request` line's capture fields; any other sender of `request` lines (the hook of bitpod PR 3 included) should call it rather than make its own `prompt_id`. It flags each missing field of T section 2 (`event_id`, `conversation_id`, `end_user_id`, `model`, `requested_at`, `request_body`, and one of `reply` or `error`). `prompt_id` is the sha256 of the text of every `system` message, in order, joined with nothing, or of the `system` field in the Anthropic shape; a text given as blocks is the text of its text blocks joined with a newline. An empty text gives no `prompt_id`, and a `developer` message is not counted. `prompt-id.vectors.json` holds the cases; bitloops' daily build follows the same rule.

`raw-key.vectors.json` holds keys `rawKey` must make (or refuse); bitloops' ingress runs the same file against its own `rawKey`, so the two cannot drift.
