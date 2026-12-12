---
id: evals/baseline
was: []
title: Write down what the replies do today, and how far to trust each figure
needs: [evals/judge-check]
tools: [status, judge_run, judge_check, query_run, step_close]
inputs: [rubric, eval_set, judge_run, judge_check, marks]
outputs: [baseline]
optional: false
human: [marker]
spends: true
settings: [measure.judge.unjudged_incomplete_share, measure.report.examples]
---
## Goal

The baseline: for each criterion, what was found on the frozen set and how far to trust it, quoting the rubric version it was measured with. It is written now, and again each time a round closes, a flip is decided or the rubric is accepted.

## Ask the person

When `status` offers the rubric's accept, it waits on the rubric's `marker` by default, or on its `customer_marker` where the company chose to confirm the questions themselves; tell the person which of the two it waits on, with the link `status` gives. Do not wait for the answer.

## Do

- If a round has closed since the last baseline, judge its marked replies again with `judge_run`, as an anchor, before closing. If more verdicts moved than in the flip control, call `judge_check` again first.
- Do not write the baseline: a job writes it by itself, every hour, once the judge run on the newest rubric version has finished, and again when something it rests on changes. It quotes that rubric version, the set and the checks.
- Wait for it: `status` lists `baseline` as missing until it is there. Then close with `step_close`, which writes no baseline.
- Read the findings with `query_run` and give them in the order the result gives, each with the words that come with it. Red lines are given even when nothing failed.
- Word every figure "of the conversations sampled", never "of all replies".
- Say who accepted the rubric: "accepted by our team" or "accepted by you". An accept of ours never reads as the company's.

## Done when

A baseline quotes the newest rubric version.

## Never

- Never type a figure; every figure comes from a query.
- Never put a counted figure and a judged figure about the same thing into one number.
- Never put verdicts of two judge versions or two set versions into one figure.
- Never call a business number (length, whether the user went on, engagement) a quality figure.
- Never say a figure got better or worse by reading two baselines side by side.
