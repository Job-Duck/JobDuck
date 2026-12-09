# Handing facts over for review

Read this in step 9, after the facts are saved as proposed.

Summarize per project: how many facts, how many stated and inferred, and the inferred ones worth checking first (lowest confidence). Then ask the user to review them in the dashboard or here in chat:

- Accept: `update_profile_fact` with `id` and `status: "accepted"`, only when the user says so.
- Reject: `update_profile_fact` with `status: "archived"` (or `delete_profile_fact` if they want it gone).
- Correct: `update_profile_fact` with the changed fields; when the user confirms an inferred fact, set `basis: "stated"` with `confidence` and `rationale` null.

Only accepted facts feed CVs. When the user recalls a new detail, save it as a new stated fact or update the matching one. When the user corrects or adds a role, project or date in the profile itself, write it with `update_profile` `{ fields, revision }` once they confirm; `experience` and `projects` are replaced whole, so send every entry.
