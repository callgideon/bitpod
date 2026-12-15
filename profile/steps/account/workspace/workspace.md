---
id: account/workspace
was: []
title: Choose or start the workspace for one product
needs: [account/org]
tools: [status, workspace_create, workspace_destroy]
inputs: []
outputs: []
optional: false
human: []
spends: false
settings: [core.workspaces_per_org, core.idle_stop_min]
---
## Goal

The session has a running workspace: one product of the company that calls a model. Everything after this runs inside it. Its state is read from the register, so this step writes no step record.

## Ask the person

Only an admin whose org has no workspace is asked, in one question: which product to look at first, and a short name for it.

## Do

1. Call `status`. It lists the org's workspaces.
   - One: it is chosen for the person.
   - Several: ask which one and pass it to `status`.
   - None, and the person is not an admin: tell them to ask an admin of the org to create one, and stop here.
2. None, and the person is an admin: ask the question, propose a short name (2 to 40 lowercase letters, digits and dashes, starting and ending with a letter or digit), and call `workspace_create` with the org and that name. If it answers that the name is taken, propose another short name and ask the person once more.
3. The answer gives the workspace's id. Call `status` with `workspace` set to that id: a new workspace starts only when a call names it. Tell the person it is starting. If the answer says to retry, wait that long and make the same call again.
4. When `status` shows the workspace running, it hands out the workspace's first step with its text and a run id. This step is done: follow that one.

If the start is slow or fails, `status` says what it waits on; tell the person that, and do not call `workspace_create` again. If the person comes back after the workspace has been idle for `core.idle_stop_min`, the first call starts it again: say they wait for the start once more.

If `workspace_create` answers that the org has as many workspaces as it may have, tell the person. Removing one is an admin's choice: `workspace_destroy`, with the org and the workspace's name, answers with the workspace's id and a link. Show the person which workspace it is and that all of its data stays in our stores; on their yes, call `workspace_destroy` again with `confirm` set to that id, or the admin confirms at the link in the browser.

If a tool answers that the org is waiting for its delete-all, tell the person that nothing in the org changes until an admin withdraws that request, and stop here.

## Done when

The workspace's state is running and `status` has returned a step with a run id.

## Never

- Create a second workspace for the same product.
- Call `workspace_destroy` unless the person asks to remove a workspace, or pass `confirm` before they say yes to that workspace.
- Tell the person a destroyed workspace's data is gone: it stays in our stores.
