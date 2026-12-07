---
id: data/data-sync/pull
was: []
title: Copy a first window of history and build it into days
needs: [data/data-sync/connector]
tools: [pull, job_status, job_cancel, status, step_close]
inputs: [data_source, mapping]
outputs: [day]
optional: true
human: []
spends: false
settings: [traffic.pull.first, traffic.pull.recount_days]
---
## Goal

A first window of history is copied, gently, into the workspace and built into days, so the first tiles show in the same sitting. The customer's database is protected before the copy is fast.

## Ask the person

Nothing, unless the estimate is large. Then one question: whether to start now or at a quieter hour.

## Do

1. Call `pull` with `dry_run`. Show the estimate: rows, size and time for the first window, which `traffic.pull.first` bounds, newest first.
2. Start the `pull`. It runs as a job; tell the person it reads slowly on purpose and that they can close the chat.
3. Use the wait for the steps that do not need the data yet, such as the interview. Check progress with `job_status` or `status` between them: rows copied of rows counted, days built of days pulled.
4. When the first day is built, tell the person the first tiles are on the dashboard and give the link. Say that the counts are a first look until each day is recounted at the store, `traffic.pull.recount_days` later; a day whose lines held then equal the store's own count reads "counted against your store, not against requests served".
5. Call `step_close`.

If the job pauses because the database did not answer, say so, and offer a replica or a smaller window; the job resumes from where it stopped. If the mapping turns out wrong, map again in the earlier step: the copied lines stay, and nothing is pulled twice.

If the person wants more history, start a second `pull` with a wider window after this one.

## Done when

The first day has its manifest, and its hours counted equal its hours held, or the difference is shown.

## Never

- Start a second pull of the same window while one runs.
- Cancel a running pull unless the person asks.
- Present a first look as closed, or any day on a pull as proven.
- Say a pull counts every request: it counts what the store holds. Only a capture shows that none is missing.
