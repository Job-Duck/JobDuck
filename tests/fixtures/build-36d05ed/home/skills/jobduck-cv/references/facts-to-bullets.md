# Turning accepted facts into bullets

Read this in steps 2 and 4 whenever `list_profile_facts` returned at least one accepted fact. Each fact has `id`, `slug`, `company`, `role`, `project`, `action`, `outcome`, `metrics`, `skills`, `tools` and `sort_order`.

## Match facts to roles

- A fact belongs to a role when its `company` equals the role's `company` (case-insensitive) and, when the fact's `role` is set, its `role` equals the role's `title`. A fact with no `role` goes under the first role at its company, the way the saved CV places it.
- Facts with no `company` belong under projects.
- A fact that matches no role in the profile is left out; list it in the report.
- A role with no matching accepted fact that fits the target keeps its title, employer, location and dates only, with no bullets; name it in the report. `get_onboarding_status` lists the roles with no accepted fact at all as `roles_without_facts`.

## Build each bullet

- **One fact, one bullet.** Build a bullet from one fact: its `action`, then its `outcome`, then its `metrics`. You may shorten wording, but copy every number in `metrics` exactly (no rounding, converting or recomputing).
- Never merge two facts' numbers into one claim, and never attach one fact's metric to another fact's action. Two facts from the same project may share a bullet only when each keeps its own number in its own clause.
- Pick a role's bullets by relevance to the target, then by the facts' `sort_order` so each project still reads as a story.
- A fact's `skills` and `tools` help you pick bullets; they do not add to the CV's skills list.
- Note each bullet's source: the fact `slug` (or `id` when it has no slug). Keep these notes for the check and the report; they do not go in the CV.

## Worked example

The profile lists `Data Engineer` at `Acme`. Two accepted facts for it:

- `pm-001`: action "Migrated nightly batch jobs from cron to a workflow orchestrator.", metrics `14 nightly jobs`.
- `pm-002`: action "Reduced failed nightly runs after the migration.", metrics `80% fewer failed runs`.

Good bullet from `pm-001`: "Migrated 14 nightly batch jobs from cron to a workflow orchestrator." Good, both numbers kept in their own clauses: "Migrated 14 nightly jobs to a workflow orchestrator; failed runs fell 80%." Wrong: "Cut failures 80% across 14 jobs each" (it ties `pm-002`'s number to `pm-001`'s scope).
