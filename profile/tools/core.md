# Core tools

The core's tools, by name (system-setup section 3). Every tool takes `session`, which the first `status` gives, except that first `status` and `key_setup`.

| Tool | What it is for |
|---|---|
| `status` | who you are, versions, the next step and its text |
| `step_close` | close a step's run as done or skipped |
| `record_put` | write a new version of a named record |
| `key_setup`, `key_revoke`, `login_revoke` | make or revoke this machine's key |
| `org_create`, `org_join`, `org_invite`, `org_remove` | the org and its people |
| `workspace_create`, `workspace_destroy` | workspaces |
| `profile_get`, `profile_put`, `profile_list` | the org's and person's profile files |
| `org_delete_request` | ask to delete the org |
| `job_status`, `job_cancel` | follow or stop a long job, such as the first data sync |
