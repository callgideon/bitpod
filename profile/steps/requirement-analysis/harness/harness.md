---
id: requirement-analysis/harness
was: []
title: Read how the product calls its model, from its own code
needs: []
tools: [context_add, record_put, step_close]
inputs: []
outputs: [harness, upload]
optional: true
human: []
spends: false
settings: [context.harness.kinds]
---
## Goal

Describe how the product calls its model: where, with which prompt template, with what filled in, and what happens to the reply. You read the code here, on this machine; nothing of the repository leaves it except the text of each prompt template.

## Ask the person

When you have read the code, show the engineer a short list of what you found and ask one question: "Is anything missing or wrong?"

## Do

- If you are not opened in the product's repository, say so and leave the step; it is optional.
- Find every place the product calls a model. Read with your own tools.
- For each kind of entry the setting names, write what you find:
  - `call_site`: a place the model is called, and what the call is for.
  - `template`: a prompt template and the names of its variables. Add its unfilled text with `context_add`, and point the entry's `text` at the key it returns. If the prompt is assembled in code with no template, say so in the note and give no `text`. If it lives in a database or a prompt tool, ask the engineer to export it.
  - `tools`: the tools offered to the model.
  - `fetched`: what is fetched into a prompt, from where, and any limit on history.
  - `reply_step`: what is done to a reply before the end user sees it.
  - `identity`: how a conversation and an end user are identified.
- Write one `harness` record per entry with `record_put`: its kind, `where` (file, lines, commit) and one plain sentence of `note`.
- A kind with nothing in the code is closed as "none found".
- With several repositories, run the step once in each; entries add up.
- At the start of a later session in this repository, compare each entry's file with its commit; if it changed, read it again.

## Done when

Each kind has an entry or "none found".

## Never

- Never send code other than a template's text. Every other entry is a pointer and a sentence.
- Never add a file that holds a key, a password or an environment's settings.
- Never write a yes on an entry; the engineer gives it on their page.
