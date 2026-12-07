---
id: requirement-analysis/metrics
was: []
title: Propose the few numbers a product person would recognise
needs: [requirement-analysis/interview]
tools: [status, query_run, query_save, record_put, step_close]
inputs: [stated, query]
outputs: [metric]
optional: false
human: []
spends: false
settings: [context.metric.max, context.metric.examples, context.metric.metric_roles]
---
## Goal

A few numbers, each computed from the traffic by a named query, each serving something a person said. They are what the diagnosis and the dashboard report against.

## Ask the person

Propose each number in their words and ask whether it is the one they would watch. Ask who answers for it.
For each number, ask: "If this got worse, what would you do?"

## Do

- If `status` shows no built day yet, stop and say so.
- For each line that asks for something, find its fate: counted (a query can tell), judged (only reading can tell, so it becomes a criterion later), or wanted, not measured (say what is missing).
- Where no named query fits, save one read-only `SELECT` over the workspace's views with `query_save`.
- Write each number as a `metric` with `record_put`: the customer's word for it, one plain sentence, the project, how it is shown, the lines it serves, its query, a baseline that is a `q:` ref from `query_run` (never a typed value), examples (one trace it counts, one it does not), who answers for it, and `if_worse`: their answer to the question above, written first as a `stated` line in their words.
- Mark one as `main`: a share or a rate, never a raw count. Others are guardrails or other.
- A number that cannot be computed yet is written with `missing`: one line on what is absent.
- If you find evidence that disagrees with a metric, record it in `contested_by` and keep the metric. If it needs a decision from them, do not settle it: start the choices step.

## Done when

One metric has a baseline, and every `pain` line is served by a metric or reads "wanted, not measured".

## Never

- Never type a number; every figure comes from a query.
- Never let a line read on the open web serve a metric.
- Never write a yes; only the person gives it, on their page.
