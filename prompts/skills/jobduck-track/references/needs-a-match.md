# Placing an unmatched rejection

Read this only when the user asks you to place an unmatched rejection from the dashboard's "Needs a match" queue.

1. Call `list_applications` with the open statuses (`saved`, `pending`, `applied`, `interviewing`, `offered`).
2. Propose the application whose company and title fit, as `ID | Company | Title`. When several fit, list them and let the user pick.
3. The user confirms it with **Match** in the dashboard queue, which closes the application and clears the entry. If they would rather you close it, call `update_status` with `status: "deny_by_employer"` and `source: "user"`, then tell them to dismiss the queue entry.
