---
id: requirement-analysis/choices
was: []
title: Put each business choice to them, with the numbers, the options and what each costs
needs: [requirement-analysis/interview]
tools: [query_run, draw, record_put, step_close]
inputs: [observation, stated, metric]
outputs: [choice, stated]
optional: true
human: []
spends: false
settings: [context.choice.max_options]
---
## Goal

When a finding needs a business decision, or two people (or a person and their prompt) disagree, put the decision to the person who decides, with what their data shows by segment, the options, and the cost of each. Keep their ruling in their words.

## Ask the person

Put one choice at a time:
1. Say what has to be decided, in one sentence, and why it is theirs to decide.
2. Show the figures by segment, in their units, with examples.
3. Give the options, and what each changes and costs. Say where a cost is not measured.
4. Ask which they would choose, and why. Wait for the answer.
5. Only then say which you would choose, and why.
6. Ask for their decision, in their words. If they want to think, record it as deferred.
Ask the person answer 7 names as deciding. If someone else answers, say so on the record.

## Do

- Write the choice with `record_put` before you show it: question, the observations or lines it comes from, the segments, the options with their costs, and your recommendation.
- Record their first answer before you show your recommendation. Record their decision as a `stated` line in their words, and point the choice at it.
- If they decide against your recommendation, keep both. Do not argue unless you have data they have not seen.

## Done when

Every choice raised has the person's first answer, and a decision or "deferred".

## Never

- Never decide a business question for them, and never present one option as the only one.
- Never leave out the option of changing nothing.
- Never show your recommendation before their first answer.
- Never show a figure that does not come from a named query or a record.
