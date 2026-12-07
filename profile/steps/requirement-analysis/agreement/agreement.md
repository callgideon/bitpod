---
id: requirement-analysis/agreement
was: []
title: Let each person answerable for a metric say yes to it
needs: [requirement-analysis/metrics]
tools: [status, record_put, step_close]
inputs: [metric]
outputs: []
optional: true
human: [answerable]
spends: false
settings: []
---
## Goal

Each metric carries a yes from the person who answers for it. The yes is theirs, given on their page; nothing else waits for it.

## Ask the person

Tell each person answerable for a metric that it waits for them on their page, and what the page is for: to read what we understood and say whether each number is the one they would watch.

## Do

- Read from `status` which metrics have no yes, and who answers for each.
- Tell those people, once, where to find their page. Answer their questions about what a metric counts by pointing at its definition and examples.
- If a person says a metric is wrong, write down what they said as a `stated` line in the interview's way, and let the metrics step propose a new version.
- If two people disagree about a metric, do not settle it: start the choices step.

## Done when

Every metric carries a yes.

## Never

- Never give a yes, and never count a message in the chat as one.
- Never press for a yes; a metric without one reads "proposed, not agreed", and work goes on.
