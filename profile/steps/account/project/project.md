---
id: account/project
was: []
title: Name the project this workspace looks at first
needs: []
tools: [status, record_put, step_close]
inputs: []
outputs: [project]
optional: false
human: []
spends: false
settings: [core.project.categories]
---
## Goal

The workspace has a project: the one use of the model the person cares about most. Every later step runs for it.

## Ask the person

One question: "Which use of the model in <product> matters most to you? One sentence."

## Do

1. Turn the answer into a short name, in the person's words.
2. Write the `project` record with `record_put`, name `project` (the store adds the id and returns the full name): `project_name`, a category from the list `status` gives, `covers` empty, `answerable` the person's role.
3. Tell the person the name, and that another project can be added later without connecting the data again.
4. Call `step_close`.

If the person cannot say which use matters, name the project after the product and leave `covers` empty; a later step proposes a split when it sees the prompts.

## Done when

A `project` record version exists for this workspace and `status` names the next step for it.

## Never

- Ask more than one question.
- Delete a project. A wrong one gets a new version, or is ended.
- Put a secret, a number or customer data in the name.
