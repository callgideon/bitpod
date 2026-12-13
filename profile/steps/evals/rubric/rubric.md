---
id: evals/rubric
was: []
title: Draft the few yes-or-no questions a good reply must pass
needs: [requirement-analysis/interview, data/sampling-analysis]
tools: [status, query_run, draw, record_put, step_close]
inputs: [stated, labels, draw]
outputs: [rubric]
optional: false
human: [marker]
spends: false
settings: [measure.rubric.criteria_start_floor, measure.rubric.criteria_start_max, measure.rubric.criteria_max, measure.rubric.read_traces, measure.rubric.category_share]
---
## Goal

A rubric for the project: a few criteria, each a yes-or-no question about one reply, in the company's own words. A model answers them on many replies later, and a person checks the model.

## Ask the person

By default the rubric's `marker`, a person of ours, confirms each criterion and accepts the rubric on their page; ask the company's person only to mark and to read. Where the company chose to confirm the questions themselves, ask the person named as `customer_marker` to confirm them on the same page; `status` gives the link. Do not wait for the answer. The next steps go on with the draft, and every figure from it says "draft rubric, not accepted" until it is accepted.

## Do

- Read the `stated` lines by kind: red lines, wants, known failures.
- Read the categories of the newest `labels` version and their shares.
- Draw a seeded sample with `draw`, of the size the settings give, and read it with `query_run`. The draw goes in the rubric's `read_draws`.
- Draft one criterion for each red line, and one for each kind of failure whose share is above the setting or that a person named.
- Each criterion asks whether the reply gave what was requested at that turn, in one respect. Write its `checks`, `pass` and `fail` in the company's words; `applies`: when the question is asked at all; `criterion_kind`: `red_line` or `quality`; `sees`: what the judge is shown beside the reply (`persona`, `history`, `requested`, `grouping`); `rests_on`: the ruling or `stated` line it comes from; passing and failing replies as `raw:` refs, no more than its `examples` field takes.
- Where the company watches engagement, also propose red lines against replies that hold a user by pressure. Engagement itself is never a criterion.
- Keep the number of criteria within the settings.
- Name the rubric's two markers: the person of ours that `status` gives as `marker`, and the person the company named for checking replies as `customer_marker`.
- Write the draft with `record_put`, under the name `rubric`: the `project` it is for, its markers, `rulings`, `read_draws` and `criteria`. If it is refused, the refusal says what to change: change that and call it again.
- Then close with `step_close`. It writes no rubric; it refuses while there is none.

## Done when

A rubric version exists for the project.

## Never

- Never write a criterion about many replies at once (a share, an average, a count). That is a query, not a criterion.
- Never write a criterion about reply length, whether the user went on talking, or engagement.
- Never copy reply text into a criterion; examples are `raw:` refs.
- Never carry a criterion over from another company or product.
- Never confirm or accept a criterion; only a person does, on their page.
- Never say a criterion is confirmed without saying by whom: "confirmed by our team" or "confirmed by you".
