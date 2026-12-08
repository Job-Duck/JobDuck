# Data

What Job Duck keeps, where it keeps it, and what counts as true. All of it is on the user's machine.

Planned (issue: Make the first-time setup comprehensive): the profile is moving from a markdown file into the store. Planned (issue: Keep the user's own CV apart from generated ones): the two CV folders.

```mermaid
flowchart LR
    subgraph WS["Workspace"]
        subgraph HM["Job Duck home: .jobduck/"]
            ST[("jobduck.db<br/>the store")]
            PM["permissions.toml<br/>modules and gates"]
        end
        IN["inbox/<br/>files to import"]
        CO["cv/original/<br/>the user's own CVs"]
        CG["cv/generated/<br/>CVs Job Duck wrote"]
        CL["cover-letters/"]
    end
```

## 1. Three kinds of data, three homes

**Records go in the store, gates go in one file, and documents stay files.**

| Kind | Examples | Lives in | Written by |
| --- | --- | --- | --- |
| **Records** | The profile, preferences, postings, applications, events, runs | The store | The engine only, through the tool server, the dashboard or the CLI |
| **Gates** | Which modules are on, how far the agent may go alone | `permissions.toml` | The user, by hand or by answering setup |
| **Documents** | CVs, cover letters, files waiting for import | The workspace's folders | The user, and the cv skill for generated ones |

- **Example 1.** "Needs sponsorship: yes" is a record. It is one validated field in the store.
- **Example 2.** "Never create an account on a job site" is a gate. It is a line in `permissions.toml` that the user can read and change in any editor.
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

## 3. A posting is its URL, and an application is the user's relation to it

**One posting per URL. At most one live application per posting.**

- **Example 1.** A find run meets a posting it has seen before. The lookup by URL finds it, and nothing is recorded twice.
- **Example 2.** The same job appears on a job board and on the employer's own site. They are two URLs; the lookup by company and title finds the first, and the agent links them and keeps one application.
- **Edge case.** The user withdrew and applies again a year later. The old application is closed, so a new one is allowed.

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

**A CV is a file the user can open. The store holds its path and the roles it is for, never its content.**

- **Example 1.** The user keeps five CVs in `cv/original/`, one per kind of role. The apply skill uploads the one listed for the posting's role, unchanged.
- **Example 2.** The cv skill writes a tailored CV to `cv/generated/`. The user's own files are never overwritten.
- **Edge case.** No listed CV fits the posting's role, or two do. The agent asks the user and records the answer for that role.
- **Open, for the Human.** The name of the generated folder: `generated`, `enhanced` or `augmented`. These pages use `generated`.

## 8. The store changes shape only by migration, and every version can read it

**Every change to the store's tables is a numbered, named migration that runs forward, once. The store is copied before any migration runs, and a migration only adds, so a build older than the store still reads the user's records.**

Planned (issue: Side-by-side binaries per channel): the copy before every migration, the name check, the rule that a migration only adds, and an older build showing a status or kind it does not know as it is. Today the store records each migration's number alone.

| Rule | Why |
| --- | --- |
| **Copied first.** The whole store is written to a snapshot file (SQLite's `VACUUM INTO`) before the first pending migration runs | A wrong migration is undone by restoring one file |
| **Additive only.** A migration adds tables, columns or rows. It never drops, renames or changes the meaning of anything a supported release reads | Stable, rc and dev open the same store, so an older build must still read what a newer one wrote |
| **Removal waits.** A column is dropped only by a later migration, once no supported release reads it (expand, then contract) | The same reason, over time |
| **Recorded by number and name.** A build that finds its number applied under another name refuses to open the store | Two branches that both add a migration 010 cannot pass each other silently |

Which binaries open the real store, and which a copy, is in [RELEASE.md](../contributing/RELEASE.md) section 1.

- **Example 1.** `jobduck-dev` adds a column for interview notes. `jobduck` opens the store next, leaves the column alone and shows every application as before.
- **Example 2.** A store holds migration 010 named `follow_up_notes`, and a build's 010 is `salary_bands`. The build refuses, names both, and changes nothing.
- **Edge case 1.** A change cannot be made by adding alone, such as splitting one column into two. The migration adds the two columns and fills them, and the old column stays filled until no supported release reads it.
- **Edge case 2.** A migration widens a CHECK constraint, such as a new status. SQLite can do that only by rebuilding the table, so the migration copies every row into the new table unchanged. An older build that meets a status or kind it does not know shows it as it is and does not change it.
- **Edge case 3.** A migration fails. It runs in a transaction, so the store is left as it was; the error names the snapshot, and nothing else runs until `jobduck doctor` passes.
