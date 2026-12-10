# MCP tools

The tools an agent calls on the tool server, `jobduck mcp`. Why they are shaped this way is in [MCP.md](../architecture/MCP.md).

Every tool checks its module's switch first and refuses, with the reason, when the module is off.

## 1. Onboarding

| Tool | Does | Refuses |
| --- | --- | --- |
| `get_onboarding_status` | Says what setup has done, what is left, which files wait in `inbox/`, and which applications added in the dashboard have a posting no agent has read yet (`postings_to_read`: application id, company and title (empty until read), URL or null, job-description absolute path or null) | Nothing |
| `mark_imported` | Records that a file in `inbox/` has been imported | A file that is not in `inbox/` |

- **Example.** The user adds Acme's role in the dashboard with only a PDF, and no company or title. `postings_to_read` lists it with the PDF's path, and the server's start-up instructions name it, until the agent reads the PDF and passes its text, with the company and title as quoted fields, to `resolve_posting`.

## 2. Profile

| Tool | Does | Refuses |
| --- | --- | --- |
| `get_profile` | Returns the profile, or the fields one skill needs, with the required fields still unset | Nothing |
| `update_profile` | Writes validated fields | An unknown field; a value of the wrong type; a call from a skill other than setup that the user did not ask for |

- **Example.** `get_profile` for the apply skill returns the eligibility fields and "unset: notice_period".
- **Edge case.** An agent tries to store a guess. The tool cannot tell, so the rule is in the skills: write only what the user said or confirmed.

## 3. Permissions

| Tool | Does | Refuses |
| --- | --- | --- |
| `get_permissions` | Returns the modules and the gates as they stand | Nothing |

No tool writes `permissions.toml`. The user changes it by hand, in the dashboard, or by answering setup.

## 4. Postings

| Tool | Does | Refuses |
| --- | --- | --- |
| `resolve_posting` | Fills a saved posting's empty fields from the page text or quoted fields the agent read, found by URL or by application id; a posting with no URL is found by application id only and is never fetched. An empty company or title, as a posting added in the dashboard has, is listed in `missing` and filled from a quoted field; one already set is never replaced | A call with neither or both of URL and application id; a proposal for a field already set |
| `search_jobs` | Searches an extra source that is switched on, and returns postings | A source that is off |

## 5. Applications

| Tool | Does | Refuses |
| --- | --- | --- |
| `find_application` | Finds the application for a posting, a company or a marker, with its documents | Nothing |
| `record_application` | Records a posting and an application on it, as saved or applied | A second live application on one posting; applied without a quoted confirmation; a posting with no URL |
| `list_applications` | Lists applications, filtered by status, with the ones waiting on the user marked | Nothing |
| `get_application` | Returns one application with its events and its documents, each with its absolute path and whether the file exists | An unknown id |
| `update_application` | Sets an application's offer pay (salary, equity, bonus, sign-on, relocation), its currency, and its title, company and location overrides; only the fields given change, and null clears one | A change of status: that is `update_status`; the note is never changed here |
| `update_status` | Changes the status, with the evidence; adds a note on an open application | A change the [statuses](STATUSES.md) do not allow; a change with no evidence |

- **Example.** `record_application` on a URL the store already has returns the existing application and says so; nothing is duplicated.
- **Edge case.** A posting held before any form is opened, such as for eligibility: `update_status` keeps it `saved` and stores the note starting `Not submitted:`.
- **Edge case.** An application the agent stopped on and the user must act on (a code, a CAPTCHA, an unanswered question): `update_status` or `record_application` sets it `pending` with a `pending_reason` naming what the user must do. Any later status clears the reason.
- **Edge case.** An application the user added in the dashboard without a URL has a `url` of null in every tool's answer; lists name it by company and title.

## 6. Interviews and follow-ups

| Tool | Does | Refuses |
| --- | --- | --- |
| `record_interview` | Adds a round or an offer to an application: its kind, its type, its time, its outcome, who it is with. Moves the status forward to `interviewing` or `offered` when it is behind, never back; on a closed application the round is recorded and the status stays | An unknown application |
| `update_interview` | Edits a round, or records how it went | An unknown round |
| `delete_interview` | Removes a round recorded by mistake | An unknown round |
| `list_follow_ups_due` | Lists the thank-you notes and follow-ups due today | Nothing |
| `record_follow_up` | Records that a note was sent, by the user | A note with no round or application |
| `set_follow_up_wait` | Sets how long to wait before a follow-up is due, for one application or as the default | A wait below one day |

## 7. Profile facts

| Tool | Does | Refuses |
| --- | --- | --- |
| `list_profile_facts` | Lists facts, by state: proposed, accepted, archived | Nothing |
| `save_profile_facts` | Saves proposed facts, each with its source in the profile | A fact with no source |
| `update_profile_fact` | Edits a fact, or accepts or archives it on the user's word | An unknown fact |
| `delete_profile_fact` | Removes a fact | An unknown fact |

- **Example.** The cv skill draws only from accepted facts and the profile's history.
- **Edge case.** A fact is edited after a CV used it. The CV file is unchanged; the next one uses the new wording.

## 8. Permits

Planned (issue: Most actions should be MCP, ours or external, instead of pure skills). The design is in [ENFORCEMENT.md](../architecture/ENFORCEMENT.md).

| Tool | Does | Refuses |
| --- | --- | --- |
| `request_permit` | Answers whether one action may run for one application: open the form, submit, create an account, send mail, read a code, move mail. Asks the user when the gate needs an approval | An action its gate does not allow; an approval the user declined; an unattended run that would need to ask |

- **Example.** `request_permit` to submit, with `autonomy` set to `confirm_each`: the user is asked, and yes returns the permit.
- **Edge case.** `record_application` as applied with no submit permit is kept and recorded as a violation.

## 9. What no tool does

| Never a tool | Why |
| --- | --- |
| Write `permissions.toml` | The user holds the gates |
| Run SQL, or read the store's file | The engine's rules would be skipped |
| Read mail or open a page | Those are the host's own tools |
| Delete an application for good | A removed record is hidden, so later mail cannot recreate it |
