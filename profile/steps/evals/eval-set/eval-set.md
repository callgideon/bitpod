---
id: evals/eval-set
was: []
title: Freeze the set of replies every judged figure is measured on
needs: [data/setup-shadow, data/sampling-analysis, evals/rubric]
tools: [status, query_run, draw, label_run, job_status, eval_set_freeze, step_close]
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
- Choose the set's prompt: the one most of the project's replies come from. `query_run` with `rejected_by_prompt` gives each `prompt_id` with the calls a user followed up, the largest first. If nearly every reply has a `prompt_id` of its own, the prompt is a template filled in per user: the set then needs the template's id, which no query gives yet, so ask our team for it.
- Draw the set with `draw`, giving two arguments only: `for_set`, the ref of the newest rubric version, and `prompt_id`, that prompt. The tool fixes the rest: the size from the setting, one reply per conversation, the seed, and leaving out the conversations of the rubric's `read_draws`. It refuses a size, a seed, a filter or a count per conversation beside them.
- The draw is checked for content before it can be used. When its answer says `gated` is false and names a `job`, follow that with `job_status`; once it is done, use the answer's `gated_ref` from here on. If it names no job, its `note` says why: say so and stop.
- Label the set's draw with `label_run`, using the newest category list: call it with `dry_run` true first, then make the same call without `dry_run`, and follow it with `job_status`. If it pauses, `status` says why; go on when it resumes.
- Freeze it with `eval_set_freeze`: the refs of the rubric version the draw was made for, the checked draw, and the newest `labels` version, the one the labelling wrote. It starts a job; follow it with `job_status`. The freeze gives each item its category and its text hash. It refuses a set with an item missing either, two items with one text hash, or an item whose prompt is in another frozen set.
- If the refusal is about the `labels` version, label the draw or use the version it names, and freeze again. On any other refusal say what it says and stop: never edit the items, and do not draw again, since a checked draw stands and the same call gives it back.
- If the draw gives fewer replies than asked, freeze what it gave. The set records the size asked and the size got.
- When the freeze's job is done, close with `step_close`. It freezes nothing; it refuses while there is no set.

## Done when

A set version is frozen, its overlap check passed, and every item has a category and a text hash.

## Never

- Never edit a frozen set.
- Never pick, add or drop items by hand.
- Never choose items by what a judge said about them.
