# Data

What Job Duck keeps, where it keeps it, and what counts as true. All of it is on the user's machine.

Planned (issue: Keep the user's own CV apart from generated ones): the two CV folders.

```mermaid
flowchart LR
    subgraph WS["Workspace"]
        subgraph HM["Job Duck home: .jobduck/"]
            ST[("jobduck.db<br/>the store")]
            PM["settings.toml<br/>modules and gates"]
        end
        IN["inbox/<br/>files to import"]
        CO["cv/original/<br/>the user's own CVs"]
        CG["cv/generated/<br/>CVs Job Duck wrote"]
        CL["cover-letters/"]
        DO["documents/&lt;kind&gt;/<br/>transcripts and portfolio files to upload"]
        AP["applications/&lt;company&gt;-&lt;id&gt;/<br/>one folder per application"]
    end
```

## 1. Three kinds of data, three homes

**Records go in the store, gates go in one file, and documents stay files.**

| Kind | Examples | Lives in | Written by |
| --- | --- | --- | --- |
| **Records** | The profile, preferences, postings, applications, contacts, events, runs | The store | The engine only, through the tool server, the dashboard or the CLI |
| **Gates** | Which modules are on, how far the agent may go alone | `settings.toml` | The user, by hand or by answering setup |
| **Documents** | CVs, cover letters, transcripts and portfolio files, job descriptions, files waiting for import | The workspace's folders | The user, the dashboard for a job description it saves, and the cv skill for generated CVs |

- **Example 1.** "Needs sponsorship: yes" is a record. It is one validated field in the store.
- **Example 2.** "Never create an account on a job site" is a gate. It is a line in `settings.toml` that the user can read and change in any editor.
- **Edge case.** Structured data is never kept in markdown. A page of prose with headings cannot be validated, and the code that reads it breaks on a renamed heading.

## 2. The profile lives in the store

**Everything about the user is a typed field in the store, defined by one schema.**

| Group | Holds |
| --- | --- |
| Identity | Name, contact details, links |
| Eligibility | Work authorization, sponsorship, relocation, start date |
| Search | Target titles, seniority, work modes, locations, pay floor, job sites to browse |
| Answers | The user's standing answers to common form questions |
| History | Experience, projects, education, skills |
| Facts | Small, reviewed statements about the user's work that a CV may draw from |
| CVs | The list of the user's CV files and the roles each is for |

- **Example 1.** Setup, the dashboard form and the agent's tools all read and write the same fields, checked by the same schema. The fields are in [PROFILE_FIELDS.md](../reference/PROFILE_FIELDS.md).
- **Example 2.** `jobduck profile export` writes the whole profile as one JSON file for backup or editing by hand; `jobduck profile import` validates it and loads it back.
- **Edge case 1.** A field with no safe default is unset until the user answers. A report of unset required fields is part of every profile read, so a skill can tell the user what is missing.
- **Edge case 2.** An older workspace has a `profile.md`. It is imported once, kept beside the store as a backup copy, and never read again.
- **Edge case 3.** New facts an agent writes for one role are drafts first, never facts. They wait in a draft set until the user reviews them, in the two tables below.

| Table | Holds | Changes |
| --- | --- | --- |
| `fact_draft_sets` | One row per augment run for one role: `company`, `title`, `experience_index`, `target` (`fill_gaps` or `expand:N`), `note`, `status` (`open`, `saved` or `discarded`), `source` (`dashboard` or `agent`), `created_at` and `closed_at` | Open until the user saves or discards it; a closed set refuses every edit |
| `fact_drafts` | The set's drafts in `sort_order`, each a fact's content and `selected`, deleted with their set | Edited, reordered, ticked or deleted while the set is open. Saving turns the ticked drafts into accepted facts in draft order, after the role's facts, and closes the set as `saved`, in one transaction |

## 3. A posting is its URL when it has one, and an application is the user's relation to it

**One posting per URL. A posting with no known URL is identified by its application's job description. One application per posting. A closed one can be reopened for a new attempt once `[apply] reapply_after_days` (default 90) have passed.**

The user adds an application in the dashboard from a job URL or a job-description PDF, chosen with a toggle; only the chosen one is sent. The dashboard asks for no company or title, saves the URL or the file, and reads neither. The posting keeps an empty company and title, and stays unresolved, until the agent reads it: at its next session start, the onboarding status lists it, and the agent reads the PDF with its file tools or opens the URL in the browser, then fills the posting's fields with `resolve_posting`, the company and title included. A company or title already set is never replaced. Until then, the dashboard shows the URL's host or the PDF's file name in their place, with an **Agent Will Read** badge, never a blank.

- **Example 1.** A find run meets a posting it has seen before. The lookup by URL finds it, and nothing is recorded twice.
- **Example 2.** The same job appears on a job board and on the employer's own site. They are two URLs; the lookup by company and title finds the first, and the agent links them and keeps one application.
- **Example 3.** A recruiter mails the user a PDF of a role that is not posted anywhere. The user picks **Job Description PDF** in the dashboard and adds the file. The board shows the file's name with an **Agent Will Read** badge. The posting has no URL; at the next session the agent reads the PDF and fills in the company, the title, the location, the work mode and the pay.
- **Edge case 1.** The employer said no, and the role is still open 3 months later. The old application closed as `deny_by_employer`, `deny_by_candidate` or `no_response` more than `reapply_after_days` ago, so applying again reopens that same application: one status event moves it from the closed status to the new one and keeps the previous attempt (its applied date, CV, confirmation and closing fields), and the posting is read again, since the job description may have changed at the same URL. A page that is blocked or gone keeps the stored posting. Undoing that event closes the application again as it was. Inside the window the reapply is refused with the date the role opens again. Every build therefore sees each posting once. An `accepted` application never reopens its posting.
- **Edge case 2.** The user adds a job with a URL that already has a live application. The dashboard refuses and links to the existing one.

## 4. A status changes only on evidence

**Each status has the evidence it needs. A tool refuses a change that lacks it.**

| Change | Evidence |
| --- | --- |
| To saved | A posting URL the agent opened |
| To applied | The site's confirmation, quoted in the note |
| To interviewing, offered | A mail or the user's word |
| To a closed status | A mail that plainly says so, or the user's word |

- **Example.** An application held back keeps the status saved, with a note that starts `Not submitted:` and gives the reason.
- **Edge case.** The site shows no confirmation page, only "we received your application" by mail. The mail is the evidence. The statuses are in [STATUSES.md](../reference/STATUSES.md).

## 5. Every change is an event

**An application keeps its history: each status change, interview round and follow-up is an event with its time and its source.**

- **Example 1.** The dashboard's timeline for an application is its events, in order.
- **Example 2.** "Which rounds need a thank-you note today?" is a query over events.
- **Edge case.** A record is removed by the user. It is marked deleted and hidden, so a mail that arrives later does not recreate it.

## 6. The marker ties a submission to its record

**Each application has an id that the agent pastes into a free-text field of the form when the user allows it.**

- **Example.** A confirmation mail quotes the cover note. The marker in it matches the mail to the application with no guessing.
- **Edge case.** The form has no editable free-text field. No marker is pasted, and matching falls back to company and title, which must be exact.

## 7. Documents are files, and the store points at them

**A CV or a job description is a file the user can open. The store holds its path, never its content.**

Each application gets its own folder in the workspace, `applications/<company>-<id>/`, or `applications/application-<id>/` while it has no company yet, named once when the first file arrives and never renamed, so a stored path stays valid. A job description is `job-description.pdf` there. The store keeps each application document's path, relative to the workspace, with its SHA-256, the name the file had when the user picked it, and the time it was added. The dashboard opens the file in the browser's PDF viewer or shows it in the system's file manager; the agent gets its full path from the application's record.

- **Example 1.** The user adds Acme's role with a PDF, and it becomes application 42. The file is `applications/acme-42/job-description.pdf`. Before the interview, the interview skill reads it from the path the application's record gives.
- **Example 2.** During an interview, the user clicks **Show in Folder** on the application and Finder opens with the file selected.
- **Example 3.** The user keeps five CVs in `cv/original/`, one per kind of role. The apply skill uploads the one listed for the posting's role, unchanged.
- **Example 4.** The cv skill writes a tailored CV to `cv/generated/`. The user's own files are never overwritten.
- **Edge case 1.** The user moves or deletes a job description by hand. The dashboard says the file is missing and offers to attach it again; the application keeps its other records.
- **Edge case 2.** No listed CV fits the posting's role, or two do. The agent asks the user and records the answer for that role.
- **Open, for the Human.** The name of the generated folder: `generated`, `enhanced` or `augmented`. These pages use `generated`.

## 8. The store changes shape only by migration, and every version can read it

**Every change to the store's tables is a numbered, named migration that runs forward, once. The store is copied before any migration runs, and a migration only adds, so a build older than the store still reads the user's records.**

Planned (issue: Side-by-side binaries per channel): an older build showing a status or kind it does not know as it is.

| Rule | Why |
| --- | --- |
| **Copied first.** The whole store is written to a snapshot file (SQLite's `VACUUM INTO`) before the first pending migration runs | A wrong migration is undone by restoring one file |
| **Additive only.** A migration adds tables, columns or rows. It never drops, renames or changes the meaning of anything a supported release reads | Every binary opens the same store, so an older build must still read what a newer one wrote |
| **Removal waits.** A column is dropped only by a later migration, once no supported release reads it (expand, then contract) | The same reason, over time |
| **Required columns carry a default.** A NOT NULL column added later always has a default, such as `applications.cv_id` defaulting to the placeholder CV 0 that a trigger and the next open rebind to a real CV | An older build's INSERT leaves the column out and must still succeed |
| **Recorded by number and name.** A build that finds its number applied under another name refuses to open the store | Two branches that both add a migration 010 cannot pass each other silently |
| **Applied by set difference.** A build applies, in number order, each of its migrations whose number the store has not recorded, even one below the store's highest. A store that records a number above the build's highest is newer, and the build applies nothing | Two branches' migrations can merge in either order without one's lower numbers being skipped |

Every binary opens this one store ([RELEASE.md](../contributing/RELEASE.md) section 1), so a migration still under review is never tested with a branch or local build against a workspace that holds real data.

- **Example 1.** `jobduck-dev` adds a column for interview notes. `jobduck` opens the store next, leaves the column alone and shows every application as before.
- **Example 2.** A store holds migration 010 named `follow_up_notes`, and a build's 010 is `salary_bands`. The build refuses, names both, and changes nothing.
- **Edge case 1.** A change cannot be made by adding alone, such as splitting one column into two. The migration adds the two columns and fills them, and the old column stays filled until no supported release reads it.
- **Edge case 2.** A migration widens a CHECK constraint, such as a new status. SQLite can do that only by rebuilding the table, so the migration copies every row into the new table unchanged. An older build that meets a status or kind it does not know shows it as it is and does not change it.
- **Edge case 3.** A migration fails. It runs in a transaction, so the store is left as it was; the error names the snapshot, and nothing else runs until `jobduck doctor` passes.
- **Edge case 4.** The user asks for a profile question to be removed everywhere, such as whether a visa can be transferred. A migration deletes that field's stored answers, which are rows, not a column; an older build that still has the field reads it as unanswered.
- **Edge case 5.** `settings.toml` is shared too, and released builds read its `[modules]` strictly. A module those builds do not know, such as `network`, is written only when it is on; once the user turns it on, an older build cannot read the file until it is upgraded ([SETTINGS.md](../reference/SETTINGS.md) section 1).

## 9. A CV is a fixed list of versioned parts, and every application names its CV

**The profile's blocks and facts are versioned, a CV is an ordered list of those versions, and nothing in it changes once saved. Every application points at the CV submitted.**

| Table | Holds | Changes |
| --- | --- | --- |
| `profile_block_versions` | One row per version of a profile block: `contact` (name, middle name, email, phone, location, links), `summary`, `experience` (the roles without their bullets), `education`, `skills`; the content as JSON with its SHA-256, unique on block and version | A profile write whose block content has a new SHA-256 adds the next version; an unchanged write adds none. Rows are never updated or deleted |
| `profile_fact_revisions` | One row per revision of a profile fact: its text and tags, unique on fact and revision | An edit that changes a fact's content adds the next revision; a change of status or order adds none. Rows are never updated or deleted, and outlive a deleted fact |
| `cvs` | One row per CV: `kind` (`original`, `tailored` or `backfilled`), the posting it was tailored for, the CV it came from, a label, and the file in the workspace with its SHA-256 | Never updated or deleted |
| `profile_skills` | One row per skill the profile may claim: `name`, `key` (the name normalized for dedup, unique), `category`, `source` (`profile`, `market` or `user`), `status` (`proposed`, `accepted` or `rejected`), `level` (`familiar`, `proficient` or `expert`, or none), `market_share` (0 to 1, the share of researched postings that mention it), `target_title`, `evidence_fact_ids` and `sort_order` | Market research only proposes; the user accepts or rejects. A proposed key gets the newest share and target title; an accepted or rejected key is never proposed again |
| `profile_skill_revisions` | One row per revision of a skill: its name, category and level, unique on skill and revision | A change of name, category or level adds the next revision; a change of status adds none. Rows are never updated or deleted |
| `cv_parts` | The CV's parts, by position: each holds exactly one of a block version, a fact revision (under `experience`) or a skill revision (under `skills`) | Written once, with the CV; never updated or deleted |
| `cv_seals` | Marks a CV whose parts are written; no part may be added to a sealed CV | Written once |
| `cv_approvals` | The user's approval of a CV exactly as saved, from the dashboard only: `cv_id` (one approval per CV), the `posting_id` it was tailored for and `approved_at`. An edit after approval is a new CV with no approval | Written once; never updated or deleted |
| `applications` | `cv_id`, never null, the CV submitted; and how it was submitted: `applied_via`, `approval`, `approved_at`, `confirmation_url`, `confirmation_ref`. A pending one also holds `pending_blocker`, one code from `PENDING_BLOCKERS` (`src/engine/applications/pending-reasons.ts`), and `pending_key`, the question an `answer` blocker waits on | `cv_id` can point at another CV, never at none. A CHECK keeps the blocker vocabulary, a blocker on every pending row and none on any other, and a key on every `answer`; any non-pending status clears both |

The block each profile field belongs to is one constant, `PROFILE_BLOCK_FIELDS` in `src/engine/profile/profile-blocks.ts`. `buildResume` in `src/engine/cv/resume.ts` turns a CV's parts into the `ResumeJSON` the dashboard renders, and reads nothing from the store. A CV with skill parts gets its Skills section from them, grouped by category in part order; a CV with none keeps the skills block version it names. Only an accepted skill can become a part. The skill categories, statuses, levels and the key rule (`skillKey`, with its aliases in `SKILL_KEY_ALIASES`) are one file, `src/engine/profile/profile-skill-schema.ts`, shared with the dashboard.

The Base CV, the one CV agents tailor from, is the user's data: the setting `cv.base_id` in `settings`, set and cleared with `PUT` and `DELETE /api/cvs/base`. Marking the Current Profile seals it first and stores the sealed CV's id; an uploaded resume has no parts and cannot be the base.

- **Example 1.** The user tailors a CV for Acme. It is saved as contact version 1, education version 2 and fact revisions 3, 5 and 9. A month later the user rewords fact 5: the fact gets revision 2, and the Acme CV still shows the old wording.
- **Example 2.** The agent records an application without naming a CV. It is bound to the newest original CV, or, when there is none, to a new original CV made of the latest version of each block.
- **Edge case 1.** A store from before CVs has applications. Migration 014 binds them all to one `backfilled` CV, so `cv_id` is never null. That CV's parts are written, and the CV sealed, the first time the store is opened after the migration: the latest version of each block, with the accepted facts' latest revisions under experience.
- **Edge case 2.** Adding a NOT NULL column means rebuilding `applications`, so migration 014 copies every row into the new table unchanged, as section 8's second edge case describes.
- **Edge case 3.** Migration 030 adds `pending_blocker` and `pending_key` by rebuilding `applications`, recreating its indexes and its unrecorded-CV trigger. A pending row whose reason is `check_submission` gets that blocker; every other pending row gets `other`, and none gets a key.
- **Edge case 4.** Migration 016 adds `skill_revision_id` to `cv_parts` by rebuilding it: every row is copied unchanged, and its three triggers (no update, no delete, no part added to a sealed CV) are dropped and recreated in the same migration, the one place they are. It also leaves a marker that the first open after it uses to split the profile's skills list into `profile_skills` rows, `source` `profile`, `status` `accepted`, category `Other` and revision 1, then removes; the split needs the key rule, which lives in code. Skills added to the profile list later are not imported again.

## 10. A contact is a person, and every message to and from them is an event

**The people the agent finds for the search, such as recruiters, hiring managers and founders, are records in the store, like applications. Each keeps its own timeline, and its status moves only by an event.**

`contacts` holds one row per person (migration 019; 020 adds `referrer`, `degree`, `department` and `team`, keeping every row and id):

| Column | Holds |
| --- | --- |
| `name`, `company` | Required |
| `role` | `recruiter`, `hiring_manager`, `founder`, `employee`, `referrer` (a peer or alum who can refer the user) or `other` |
| `title` | The person's job title |
| `degree` | The connection degree the site shows: 1, 2 or 3, or empty |
| `department`, `team` | Where the person sits in the company, or empty |
| `application_id` | The application the person is for, or empty; deleting the application empties it and keeps the contact |
| `profile_url`, `email` | How the person is reached. Each is unique: the same profile URL, or the same email in any letter case, is one contact |
| `channel` | `linkedin`, `x` or `email`: the channel the introduction goes or went on |
| `status` | `found`, `drafted`, `requested`, `connected`, `replied`, `referred`, `meeting`, `no_reply` or `declined` |
| `relevance` | Short free text: why this person |

`contact_events` holds the timeline, one row per event, deleted with its contact:

| Column | Holds |
| --- | --- |
| `kind` | `found`, `drafted`, `sent`, `connected`, `reply`, `status_change` or `note` |
| `channel` | The channel the event happened on, or empty |
| `body` | The message text, the reply text or the note |
| `from_status`, `to_status` | Set when the event moved the status |
| `source` | Who made it (migration 021), as on application events: `agent` (the default, and every event from before 021), `user` (something the user did and reported) or `dashboard` (the user's edit in the dashboard) |
| `account` | The normalized account an agent `sent` went from (migration 028), checked against the Networking account for its channel; optional on a `user` event; null on events from before 028 |
| `occurred_at` | When it happened; the daily send cap counts the agent's `sent` events by the local calendar day of this time |

| Event | Moves the status to |
| --- | --- |
| `drafted` | `drafted`, only from `found` |
| `sent` | `requested`, from `found` or `drafted` |
| `connected` | `connected`, from `found`, `drafted`, `requested` or `no_reply` |
| `reply` | `replied`, unless the contact is already `replied`, `referred`, `meeting` or `declined` |
| `status_change` | Any status: the user corrects one by hand |

`contact_ties` (migration 020) holds how close each person is to the user, as the agent read it in the user's own signed-in session, one row per tie, deleted with its contact. A tie the page does not show is never recorded. Ties are written only through `record_contact` and `update_contact`, whose list replaces them all.

| Column | Holds |
| --- | --- |
| `kind` | `known`, `mutual`, `alumni_school`, `alumni_employer` or `recent_post` |
| `evidence` | Required, not blank: what the page shows, quoted or summarised |
| `via` | The mutual's name, the school or the employer, or empty. One tie per contact, kind and `via` |

A contact's warmth is the warmest kind it holds, in the order `known`, `mutual`, `alumni` (either alumni kind), `recent_post`, then `cold` for a contact with no ties. Ranking by warmth sorts by warmth, then by role decision power (`hiring_manager`, `founder`, `recruiter`, `referrer`, `employee`, `other`), then by the latest activity.

- **Example 1.** The agent records a recruiter at Acme. The contact starts as found, with a found event; the user sends the drafted request, and the sent event moves it to requested, keeping from and to.
- **Example 2.** The agent records the same LinkedIn profile again from another posting. The existing contact comes back, and nothing is recorded twice.
- **Edge case 1.** The daily send cap is reached. A further agent sent event on the same local day is refused, and the contact keeps its status. A `user` or `dashboard` sent is still logged and never counts toward the cap.
- **Edge case 2.** A contact in requested has no reply event after the last sent one for `[network] no_reply_days`. It is listed as due to be marked no reply; the status changes only when the user or the agent sets it.
- **Edge case 3.** A contact recorded before migration 020 has no ties and reads as `cold` until the agent records one the page shows.
- **Edge case 4.** The user messaged a person themselves and logged it as a `user` sent. An agent sent to that person is refused: the agent sends at most one intro, and none once anyone messaged the person. A `user` or `dashboard` sent is never refused for an earlier one.

## 11. A sorted mail thread is a ledger row, and a move names its account

**The store keeps a verdict per mail thread, never the mail.** `mail_sorts` holds one row per Sort Mail run (who started it, the host, the outcome and its counts; `wrong_account`, added by migration 029, marks a run that stopped because the mail connector was not signed in to `[track] mail_account`), and `mail_threads` one row per thread the sort checked: the thread id, its newest message id, the `result` (`applications`, `rejections`, the kept `interviews`, `assessments`, `offers` and `recruiters` added by migration 032, or `untouched`), the reason for an untouched one, whether its body was read, the run's `sort_id` and when it was checked. No sender, subject or body is stored. A thread is read again only when its newest message changes. A kept thread may also name the `application_id` it was matched to, the `event_id` of the round recorded from it (both set to null when that row is deleted), the `company` the agent named, and `handled_at`, when the user marked it handled on the dashboard; `mail_sorts` counts the kept results too. Only kept rows hold those four columns: `recordMailThreads` clears them on every other result, and no CHECK enforces it, so an older build's upsert, which never names them, still succeeds on the same store. Migration 032 drops every `untouched` row, so the next sort judges that mail under the six-label rubric. A kept thread stays kept until the user replies or marks it handled: when a newer message is left `untouched` with `user_last`, the untouched verdict replaces the kept row and the thread leaves Needs You (the user replied, so it is handled); with `body_not_read` the kept row stays as it is, so `check_mail_threads` offers that message again; with any other reason the kept row keeps its result, links and `handled_at` while its newest message id, `checked_at` and `account` advance, so that message is not offered again and Needs You orders and links the thread by its newest message. In both cases the row's `untouched_sort_id` (migration 033) is set to the sort in flight, and `countThreadsForSort` counts a row by the verdict that sort recorded last: `untouched` when `untouched_sort_id` names the sort, else its `result` when `sort_id` does, so the sort's counts match what the agent reported and the run ends `sorted`. Any other verdict clears `untouched_sort_id`. `check_mail_threads` returns each thread's stored result as `previous_result`, so the skill removes the previous kept label when a thread is judged as another kept kind, or filed as an application or rejection.

`mail_sorts.searched_after` (migration 034) is the ISO time the run searched mail after, null when it searched the whole Inbox. `mail_sorts.window_recorded` (migration 034, default 0) is 1 on every row `startMailSort` writes, so only runs that recorded their window move it: a `sorted` run from before migration 034 is ignored, and the first sort after the upgrade searches the whole Inbox, judging the mail migration 032 un-judged. `startMailSort` sets `searched_after` from `mailSortWindow`, from the latest `sorted` run with `window_recorded` set: its `started_at` minus `MAIL_SORT_WINDOW_OVERLAP_MS` (one hour, for clock skew and late delivery) when that run was complete, that run's own `searched_after` when it stopped at the thread limit (its `detail` is `MORE_MAIL_LEFT`), so the next run finishes the same mail, and null with no such run. Runs with any other outcome never move it. The run's prompt turns it into Gmail's `after:<epoch seconds>`; `check_mail_threads` still drops the overlap's threads already judged. A sort started in chat writes no row, so it does not move the window; it reads it with `get_mail_sort_window`.

`mail_threads.account` (migration 028) is the account the run passed to `record_mail_threads`, stored on every row of that call. It is checked against `[track] mail_account` and normalized whenever any thread in the call was moved, and is stored as given when every thread was left untouched. It is null when no account was passed, and on rows from before 028.

- **Example.** A sort moves a rejection in `you@example.com`: its row holds `result` `rejections` and `account` `you@example.com`.
- **Edge case.** The connector is signed in to another mailbox: the skill's account check stops the sort before it searches, so nothing moves. If a run skips that check and moves a thread anyway, `record_mail_threads` refuses to record it: the move in the mailbox has already happened and the thread has left the Inbox, but no ledger row names it.
