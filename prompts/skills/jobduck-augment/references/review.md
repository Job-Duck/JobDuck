# Handing drafts over for review

Read this in step 9, after the drafts are saved with `save_fact_drafts`.

Summarize per project: how many drafts, how many stated and inferred, and the inferred ones worth checking first (lowest confidence). Then send the user to the dashboard's Review Drafts panel for the role: there they edit a draft's wording, reorder the drafts, untick or remove the ones they do not want, and save the ticked ones as accepted facts in that order, or discard the set. Nothing reaches a CV until they save.

When the user reviews here in chat instead, rewrite the set with `save_fact_drafts` with its `set_id` and `mode: "replace"`, holding the drafts they keep, in their order, with their corrections; when they confirm an inferred draft, make it `basis: "stated"` with `confidence` and `rationale` null. Saving the set as facts stays theirs, on the dashboard.

Facts already saved keep their own review:

- Correct: `update_profile_fact` with the changed fields.
- Reject: `update_profile_fact` with `status: "archived"` (or `delete_profile_fact` if they want it gone).
- Accept a proposed fact: `update_profile_fact` with `id` and `status: "accepted"`, only when the user says so.

Only accepted facts feed CVs. When the user corrects or adds a role, project or date in the profile itself, write it with `update_profile` `{ fields, revision }` once they confirm; `experience` and `projects` are replaced whole, so send every entry.
