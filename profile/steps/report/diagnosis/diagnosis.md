---
id: report/diagnosis
was: []
title: The written report on the company's own traffic
needs: [requirement-analysis/metrics]
tools: [status, report_get, step_close]
inputs: [stated, metric, prices]
outputs: [report]
optional: false
human: []
spends: false
settings: [context.report.release]
---
## Goal

The company receives a written report on its own traffic: what is wrong, how often, what it costs, and what could be done. It is built and released by itself once the first day of traffic is built, and built again when what it rests on changes.

## Ask the person

Nothing. When a report is released, tell the person who asked for it where to read it.

## Do

- If `status` shows no built day yet, stop and say so.
- Read from `status` whether a report is released. If none is yet, say what it waits on, as `status` gives it.
- When one is released, read it with `report_get` and tell the person where to open it. Point out what it says it cannot say yet and what it needs for that.
- If the person asks about a figure, open the figure's own reference; do not restate it from memory.
- The step can be run again at any time; a newer report replaces the one you read.

## Done when

One version of the report is released.

## Never

- Never write a figure yourself, round one, or say what a change would save.
- Never show a report that is not released.
