# The dashboard

The user's own window on the store: a local web app, opened with `jobduck dashboard`, for seeing the job search and editing the profile without an agent. How its pages are built is in [UI.md](../contributing/UI.md).

```mermaid
flowchart LR
    U["User's browser"] -- "pages" --> W["web/: React pages"]
    W -- "HTTP on this machine" --> S["dashboard/: server and API"]
    S --> EN["Engine"]
    EN --> ST[("Store")]
    AG["Agent"] -- "tools" --> EN
```

## 1. A second client of the same engine

**The dashboard and the agent call the same engine functions. Neither holds data the other cannot see.**

- **Example 1.** The agent records an application; the dashboard shows it on its next refresh.
- **Example 2.** The user fixes a location in the dashboard; the next agent run reads the new value.
- **Edge case.** Both write the same field at once. The profile carries a revision, the later write is refused, and its caller reads again.

## 2. It runs on the user's machine only

**The server listens on the local address, serves pages built into the binary, and calls nothing outside.**

- **Example.** With no network, the dashboard still opens and shows everything.
- **Edge case.** Another program on the machine calls the API. Requests that do not come from the dashboard's own page are refused.

## 3. What the user does there

| View | The user can |
| --- | --- |
| Applications | See every application by status, as a list or a board; open its timeline; change a status, add a note, a round or a follow-up; add an application by hand with its job description PDF; and see the last scheduled run |
| Network | See every contact the agent found, filter them by status, channel and role, open a contact's messages and replies, and correct its status |
| Jobs | See the postings the agent found, filtered by status |
| Profile | Read and edit every profile field, with the same validation the agent's tools use; review, edit and order the experience facts, and talk to the agent about them |
| Settings | See each module and gate, and change one with a click: applying, salary questions, consents, saved answers, email tracking, scheduled runs and CVs |
| Setup | Walk through the setup questions as a wizard, and upload a resume or a CV |

`jobduck dashboard --view` opens `applications`, `profile`, `facts` (the profile's facts), `settings` or `welcome` (the setup wizard).

- **Example.** The setup wizard and the setup skill ask the same questions, from the same schema, and either can finish what the other started.
- **Edge case.** A field is unset and required. The profile view marks it, and the applications view says which held applications wait on it.

## 4. Forms come from the schema

**A profile form is rendered from the profile's one schema: its fields, types, options and which are required.**

- **Example.** A new profile field appears in the wizard, the profile view and the agent's tools from one change to the schema.
- **Edge case.** A field needs a custom control, such as a list of experiences. The schema names the control; the page still holds no field list of its own.

## 5. The agent is one click away, never required

**Anything the dashboard does, it does without a model, except the Profile chat. Where a job needs judgment, the dashboard says which sentence to give the agent.**

The Profile chat, and augmenting a role from the facts, start the user's own agent host on this machine with only the profile tools, the way a scheduled run does. No model is called by Job Duck itself.

- **Example.** "Import this resume" on the setup view stores the file in `inbox/` and tells the user to say "set up Job Duck" in their agent.
- **Edge case 1.** The user has no agent open. The upload still succeeds, and the next session's first tool call reports the file as waiting.
- **Edge case 2.** No host that can run the Profile chat is set up. The chat says so, and the rest of the dashboard works as before.

## 6. The Network page shows the contacts the agent records and the user adds

**The agent finds people and logs each message through its tools; the Network page shows them and lets the user add a contact, edit its details, log their own entries and correct the status. Every event records its `source`, and the timeline labels it Agent or You.**

| Route | Answer |
| --- | --- |
| `GET /api/contacts` | `{ contacts, statuses, roles, channels }`: each contact with `last_event_at` and its application's `application_company` and `application_title`; optional query filters `status`, `channel`, `role`, `company`, `application_id` |
| `GET /api/contacts/:id` | The contact with its `events`, oldest first, each with `kind`, `channel`, `body`, `from_status`, `to_status`, `source` (`agent`, `user` or `dashboard`) and `occurred_at` |
| `POST /api/contacts` | Takes `{ name, company, role?, channel?, profile_url?, email?, application_id?, note? }` and records the contact with source `dashboard`, the note as its first `note` event; answers `{ id, contact }`. A `profile_url` or `email` another contact already has is refused with 409 and `existing_contact_id` |
| `PATCH /api/contacts/:id` | Edits the descriptive fields given: `name`, `role`, `title`, `company`, `application_id`, `profile_url`, `email`, `channel`, `degree`, `department`, `team`; `null` clears an optional one. Ties, relevance and the status stay as they are |
| `POST /api/contacts/:id/events` | Takes `{ kind, body?, channel?, occurred_at? }` with kind `sent`, `reply`, `connected` or `note` and logs it with source `dashboard`, moving the status as the agent's entry would |
| `PUT /api/contacts/:id/status` | Takes `{ status, note? }`, moves the status and records a `status_change` event with source `dashboard`; answers the contact as `GET /api/contacts/:id` does |
| `GET /api/applications/:id` | Also carries the application's `contacts`, which its sheet lists, each linking to `#network/<contact id>` |

- **Example.** The agent logs a reply; the contact's status becomes Replied and the reply shows in its timeline on the next refresh.
- **Example.** The user adds a recruiter they met, then logs the message they sent on LinkedIn; the status becomes Requested and the timeline labels the entry You.
- **Edge case.** The agent's daily send cap is reached, or the contact already has a sent. A sent the user logs here is still saved: the cap and the one-intro rule limit only the agent's sends.
- **Edge case.** The network module is off. The page still lists every contact, and contacts can still be added, edited, logged and corrected, as application edits can with the track module off; with no contacts it says the module is off and links to Settings.
- **Edge case.** A message body holds markup. It is shown as plain text, never as HTML, because it is someone else's words.

## 7. Needs You lists the mail that waits on the user, and the interviews ahead

**Sort Mail keeps an interview invite, an assessment, an offer or a recruiter's question in the Inbox, labelled; the dashboard lists each one until the user marks it handled, beside the interview rounds of the next 14 days.**

| Route | Answer |
| --- | --- |
| `GET /api/needs-you` | `{ threads }`: the kept threads (`interviews`, `assessments`, `offers`, `recruiters`) not yet handled, newest first, each with `thread_id`, `kind`, its Gmail `label`, `account`, `checked_at`, `company` (the matched application's, else the one the agent named), `application` `{ id, company, title }` or null and the recorded `round` `{ id, stage_type, scheduled_at }` or null. No subject, sender or text is stored |
| `POST /api/needs-you/:thread_id/handled` | Marks the thread handled and answers the remaining `{ threads }`; 404 when no kept thread has that id |
| `GET /api/interviews/upcoming` | `{ interviews }`: interview rounds of applications not closed, scheduled from the start of today through the end of today plus `UPCOMING_INTERVIEW_DAYS` (14) in this computer's time zone, soonest first, each with `id`, `application` `{ id, company, title }`, `stage_type`, `scheduled_at` and `when`: `today`, `tomorrow` or `later` |

- **Example.** Acme invites the user to a technical round next Wednesday. Sort Mail labels the thread `Job Duck/Interviews`, records the round on the Acme application, and the round is listed under upcoming interviews until its day passes.
- **Edge case.** The user replies to the thread. The next sort finds the user's message newest, leaves the thread untouched with reason `user_last`, and it leaves Needs You without being marked handled.
- **Edge case.** A thread marked handled gets a new message. The next sort records it again with the new message id, and it is listed again.
- **Edge case.** A listed thread gets a new message the classifier is not certain about. The next sort leaves it untouched but it stays listed, with its kind, application and round, until the user replies or marks it handled.

## 8. The Sort Mail Log lists the recent mail sorts

**Each Sort Mail run, from the dashboard or the daily run, is a `mail_sorts` row; the Applications page's Sort Mail Log button, beside Sort Mail, opens a dialog listing them newest first, and it reloads while open whenever a sort starts or finishes.**

| Route | Answer |
| --- | --- |
| `GET /api/mail/sort/log` | `{ sorts }`: the latest sorts, newest first (`started_at`, then `id`), each with `id`, `started_at`, `finished_at` (null while running), `source` (`dashboard` or `schedule`), `outcome`, the counts (`applications`, `rejections`, `interviews`, `assessments`, `offers`, `recruiters`, `untouched`), `searched_after` (null for the whole Inbox), `detail`, `error` and `summary`, Job Duck's own one-line description of the row. Optional `limit` from 1 to `MAIL_SORT_LOG_MAX_LIMIT` (200), default `MAIL_SORT_LOG_DEFAULT_LIMIT` (50); any other value is refused with 400 |

The dialog's columns are Started and Window in the browser's local time (Window reads Whole Inbox or After the time searched from), Source (Dashboard or Schedule), Result (Running while unfinished), the Applications, Rejections, Kept and Untouched counts of a sorted run, and a Detail with a sorted run's note about mail left for the next sort or why any other run did not sort. No text the agent wrote is stored or shown.

- **Example.** The daily run sorts at 08:00 and the user sorts again at 14:00. The log lists the 14:00 run first, from Dashboard, with Window After 07:00, then the 08:00 run from Schedule.
- **Edge case.** No sort has run yet. The dialog says No Mail Sorts Yet instead of an empty table.
- **Edge case.** A sort is running when the dialog opens. Its row reads Running with no counts, and the row updates when the sort finishes.
