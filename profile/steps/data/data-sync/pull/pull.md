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

Nothing. The first pull starts by itself: the hourly timer takes a data source once its mapping is saved, in the step before this one, and nobody has to ask.

## Do

1. Tell the person the first window, which `traffic.pull.first` bounds, newest first, is being copied by the hourly timer; it reads slowly on purpose, and they can close the chat.
2. Use the wait for the steps that do not need the data yet, such as the interview. Check progress with `status` between them: its line "Pulled: <data source>, <built> of <pulled> days built" counts the days built of the days pulled, per data source. A day whose source was left out of the build (its mapping failed on that day) is not counted as built.
3. When the first day is built, tell the person the first tiles are on the dashboard and give the link. Say that a pulled day is counted against your store, not against requests served, and that its count is a first look until the store is counted again, `traffic.pull.recount_days` later: a day whose lines held still equal the store's own count then reads "closed". A day the store holds no row of is built as a day of 0 lines.
4. Call `step_close`.

If the pull pauses, `status` and `job_status` say why, and the timer goes on from where it stopped once the cause is gone:
- a declared table with no index on its time column, above `traffic.pull.table_bytes_without_index`: send the person to `data_source_check`, which says why and gives the ways out;
- the first window is larger than our limits: our team raises the limit for that org or lowers its `traffic.pull.first`; say so and that nothing is needed from them;
- the database did not answer: say so, and offer a replica;
- our server's disk is low: nothing for the person to do; it goes on by itself.

If the mapping turns out wrong, map again in the earlier step: the copied lines stay, nothing is pulled twice, and the days are built again through the new mapping.

If the person wants more history after the first pull is done, call `pull` with a wider window (`dry_run` first, to show rows, size and time). A window never counts as the first pull.

## Done when

The first day has its manifest, and its hours counted equal its hours held, or the difference is shown.

## Never

- Start the first pull by hand: the timer starts it, and a window is no way around a pause.
- Start a second pull of the same window while one runs.
- Cancel a running pull unless the person asks.
- Present a first look as closed, or any day on a pull as proven.
- Say a pull counts every request: it counts what the store holds. Only a capture shows that none is missing.
