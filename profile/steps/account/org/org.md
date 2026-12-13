---
id: account/org
was: []
title: Join or create the person's company on bitloops
needs: []
tools: [status, org_join, org_create, org_invite]
inputs: []
outputs: []
optional: false
human: []
spends: false
settings: [core.orgs_created_per_day, core.invites_per_org_day]
---
## Goal

The session belongs to an org: the person's company on bitloops. Its state is read from the register, so this step writes no step record.

## Ask the person

Only what the register cannot answer, one question at a time: which org, when they belong to several; whether someone at the company has set bitloops up already, when they belong to none and have no invite; the company's name, when they create one.

## Do

1. Call `status`. It lists the orgs the person belongs to, and the invites waiting for the email they signed in with, once that email is confirmed.
2. **An invite.** Call `org_join` with its id and give the person the link. They accept in their own browser; a tool cannot accept for them. Then call `status` again.
3. **One org.** Nothing to ask: the session is bound to it.
4. **Several orgs.** Show the list, ask which one, and pass it to `status`.
5. **No org and no invite.** Ask: "Has someone at your company set bitloops up already?"
   - Yes: tell them to ask that person for an invite to the email they signed in with, and stop here until it arrives.
   - No: ask for the company's name, propose a short name from it (3 to 40 lowercase letters, digits and dashes, starting and ending with a letter or digit), say they will be its admin, and when they agree call `org_create` with `display_name` the company's name and `short_name` the short name.
6. If `org_create` answers that an org exists for the company's email domain, tell the person and suggest they ask its admin for an invite. Call `org_create` again with `confirm_new` only if the person says yes to a separate org.
7. When an admin names someone to bring in, call `org_invite` with that email and a role, `member` unless they say `admin`. bitloops emails that address a link to accept, which can take up to an hour; tell the admin to let the person know as well, and that they sign in with that address. The invited person's own `status` then lists the invite, and their `org_join` gives them the link. An invite ends after its days; then the admin calls `org_invite` again.

If an invite has expired, say so and ask them to get a new invite from an admin. If it was sent to another address than the one the person signed in with, say so and tell them to sign in with the address the invite was sent to.

If a tool answers that the org is waiting for its delete-all, tell the person that nothing in the org changes until an admin withdraws that request, and stop here.

## Done when

The register holds a `member` row for the person in an org, and `status` names that org for this session.

## Never

- Accept an invite for the person, or tell them it is accepted before they have done it in their browser.
- Create a second org for a company without the person's own yes to a separate org.
- Write a person's email anywhere but the invite.
- Ask more than one question at a time.
