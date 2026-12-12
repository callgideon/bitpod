---
id: evals/judge-check
was: []
title: Judge every reply on every criterion, and check the judge against a person
needs: [evals/rubric, evals/eval-set]
tools: [status, judge_run, judge_check, job_status, record_put, step_close]
inputs: [rubric, eval_set]
outputs: [judge_run, judge_check]
optional: false
human: [marker, customer_marker]
spends: true
settings: [measure.rubric.rewordings_max, measure.flip.items, measure.check.marks_floor, measure.check.marks_rare_floor, measure.check.fails_floor, measure.check.agreement_floor, measure.check.kappa_floor, measure.check.customer_marks_max, measure.check.customer_marks_rare_max]
---
## Goal

A verdict from the judge on every item of the frozen set for every criterion, and for each criterion a check of the judge against one person's blind marks. A criterion's figures count as measured only once its check passes; until then they are leads.

## Ask the person

When a round opens, tell the person it names that replies are waiting on their page, and give the link `judge_check` returns. When the judge answered a reply both ways, tell the person of ours `status` names that it waits for them. Do not wait for either: the next step goes on, and its figures say what is not yet checked or read.

## Do

- Run `judge_run` on the newest rubric version and the frozen set: make its dry run first, then start it with the dry run's id. Follow it with `job_status`. If it pauses, `status` says why; go on when it resumes. The flip control, which judges some of the replies a second time, runs by itself at the end of this run.
- For each criterion, call `judge_check`. With too few marks it returns a round and a link, never verdicts; pass the link on. A round asks the overall question once per reply, then its one criterion, never another.
- When `judge_check` says the company's person has marked as many replies of a criterion, under its current wording, as the settings allow, ask them no more: report the company's person's check of that criterion as unchecked, "too few marks".
- When a round closes, call `judge_check` again. It returns the outcome and the replies where the judge and the person disagree. Go through those with the person and sort each into one of four:
  - the criterion is unclear: reword it with `record_put`, under the name `rubric`, which makes a new rubric version and needs fresh marks;
  - the judge is wrong: write that down for that reply when you close the step; nothing on this side changes the judge;
  - the person changed their mind: they correct their own mark on their page;
  - the judge cannot see what the person knows: propose dropping the criterion, and list it as not judged.
- When a criterion has been reworded as often as the setting allows and still does not agree, report it as not judgeable, from the person's marks alone.
- Close with `step_close` once the run has finished and every criterion has a round open or closed. Do not wait for the marks.

## Done when

For the newest rubric version: the run has finished, its flip control with it, and every criterion has a round open or closed.

## Never

- Never mark a reply, and never tell a marker what the judge said about a reply in their round.
- Never count a reply that was already returned as a disagreement in a new check of the same criterion.
- Never reword a criterion or the judge's request until it stops refusing; a judge that refuses is replaced.
- Never give a figure of a criterion that has not passed its check as a measurement; it is a lead.
