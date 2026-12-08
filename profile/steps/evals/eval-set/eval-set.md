---
id: evals/eval-set
was: []
title: Freeze the set of replies every judged figure is measured on
needs: [data/setup-shadow, data/sampling-analysis, evals/rubric]
tools: [status, draw, label_run, job_status, step_close]
inputs: [labels, draw, rubric]
outputs: [eval_set]
optional: false
human: []
spends: true
settings: [measure.set.items]
---
## Goal

A frozen set of replies from the project's traffic: one reply from each conversation, all from one prompt, each with its kind of request. Every judged figure is measured on it. A frozen set never changes; a new set is a new version.

## Ask the person

Nothing.

## Do

- If `status` shows no built day yet, stop and say so.
- Draw the set with `draw` as this set's freeze: the size the setting gives, the project's `prompt_id` as `status` names it, one reply per conversation.
- Leave out the conversations of the draws in the rubric's `read_draws`.
- Label the set's draw with `label_run`, using the newest category list: make its dry run first, then start it with the dry run's id, and follow it with `job_status`. If it pauses, `status` says why; go on when it resumes.
- Freeze it with `step_close`. The freeze gives each item its category from the newest `labels` version and its text hash. It refuses a set with an item missing either, two items with one text hash, or an item whose prompt is in another frozen set. On a refusal for a shared text hash or another set's prompt, draw again with another seed; never edit the items.
- If the draw gives fewer replies than asked, freeze what it gave. The set records the size asked and the size got.

## Done when

A set version is frozen, its overlap check passed, and every item has a category and a text hash.

## Never

- Never edit a frozen set.
- Never pick, add or drop items by hand.
- Never choose items by what a judge said about them.
