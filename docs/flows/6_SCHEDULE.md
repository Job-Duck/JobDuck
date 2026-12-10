# 6. Schedule

Find, and apply when allowed, run each day with no one at the keyboard. An unattended run follows every rule of an attended one, and holds wherever a person would be asked.

```mermaid
flowchart LR
    OS["The system's scheduler, at the set time"] --> R["jobduck schedule run"]
    R --> P{"Schedule on, module on?"}
    P -- no --> X["Recorded as skipped, with why"]
    P -- yes --> F["Find: one fresh headless session"]
    F --> M{"Mode is apply?"}
    M -- no --> E["Run recorded: result and cost"]
    M -- yes --> A["Apply: a second fresh session, given only the open applications"]
    A --> E
    E -. "[schedule] sort_mail" .-> S["Sort mail: one more session, through the mail connector"]
```

## 1. The system's own scheduler starts it

**`jobduck schedule install` adds one daily job to the operating system's scheduler. Job Duck runs no background service.**

- **Example.** At 08:00 local time the scheduler runs `jobduck schedule run` in the workspace.
- **Edge case.** The machine was asleep at the set time. The scheduler's own catch-up rule applies; Job Duck never runs twice for one day.

## 2. The host runs it, through the adapter

**A scheduled run is the host's own headless session, started by the adapter, under the user's own login.**

- **Example.** The engine builds the prompt and the list of tools the run may use; the adapter builds the host's command.
- **Edge case.** The host is signed out. The run is recorded as failed with that reason (`the agent host is signed out: <fix>`), and the next attended session says so first. A sign-in that ends soon is logged and shown, and the run goes on.

## 3. Two fresh sessions, never one long one

**Find runs first. Apply then starts as a new session that is given only the open applications, up to the cap.**

- **Example.** Find saves six postings. Apply receives those six and yesterday's two that are still open, and nothing of find's conversation.
- **Edge case.** An application is held with a reason. It is not handed to apply again until the reason changes.
- **Edge case.** `[schedule] sort_mail` is on. One more session sorts job mail once, at the end of the run, whatever find or apply returned. Before it, a precheck reads which mail connector the host has, and it may use only that connector's labelling tools. Its result is recorded on its own and never changes the run's outcome.

## 4. No one to ask means hold

**Where an attended run would ask the user, an unattended run holds the application as saved with the question.**

- **Example.** A form asks something the profile cannot answer. The application waits, and the run moves to the next.
- **Edge case.** Apply's autonomy is confirm each. The scheduled run does find only, and leaves the shortlist for the user to approve.

## 5. A run is bounded

**Each run has one timeout, a turn limit and a cap on applications. All three are settings.**

- **Example.** The timeout covers find and apply together, so a slow find leaves apply less time, never extra.
- **Edge case.** The timeout strikes mid-application. What was recorded stays; the open form is abandoned, and its application is still saved.

## 6. Every run leaves a record

**Each run is a row in the store: when it started, what it did, what it cost, how it ended.**

- **Example.** The dashboard's runs view shows "08:00, find: 6 saved; apply: 3 applied, 3 held".
- **Edge case.** Preparing the run fails before any session starts. The row still exists, with the error, so a silent day is never mistaken for a quiet one.

## 7. A dry run shows the plan

**`jobduck schedule run --dry-run` prints what would run, and starts nothing.**

- **Example.** It shows both sessions' commands and the applications apply would receive.
- **Edge case.** The plan cannot be built, such as an unreadable store. The dry run names the error and exits with failure.
