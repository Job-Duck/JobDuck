# Design principles

The eleven principles behind Job Duck's design. Each has one rule and a few examples, from the easy case to an edge case. Every other page applies them.

```mermaid
flowchart LR
    P["Profile: who the user is"] --> F["Find: postings that fit"]
    F --> S["Shortlist, saved in the store"]
    S -->|"the user approves"| A["Apply: the agent fills and submits"]
    A -->|"the site confirms"| R["Recorded as applied"]
    R --> T["Track: mail, interviews, offers"]
```

## 1. The user's own agent does the work

**Job Duck is not an agent. It gives the user's own agent what it lacks for a job search: a store, tools, skills and gates.**

- **Example 1.** The user says "find jobs" in Claude Code. Claude Code's model reads Job Duck's find skill, browses with its own browser tool, and records what it finds through Job Duck's tools.
- **Example 2.** Job Duck runs no model and holds no model key for the search. The host does that under the user's own login.
- **Edge case.** A scheduled run has no user at the keyboard. Job Duck still starts the host's own headless session, through the adapter, and never a model of its own.

## 2. Local first

**Everything about the user stays on the user's machine. Personal data leaves it only for the site the user applies to.**

- **Example 1.** The profile, the CVs and every application are in the workspace. There is no Job Duck account and no Job Duck server.
- **Example 2.** A bug report template says never to paste real mail or a CV, and the repo's tests use fictional people only.
- **Edge case 1.** The host's model sees what the agent reads. That is the user's own agreement with their host, and Job Duck adds no second place the data goes.
- **Edge case 2.** Planned (issue: Feedback command: auto-submit workflow violations to our issue board when the user opts in): a report about Job Duck itself may leave the machine when the user opted in. It holds no personal data, by its shape: [7_FEEDBACK.md](../flows/7_FEEDBACK.md).

## 3. The agent browses like the user would

**Job sites are reached through the host's browser, signed in as the user, with no site API, scraper or stored password.**

- **Example 1.** On a job board, the agent types the query, reads the results and opens the postings that look right.
- **Example 2.** An application form on any applicant tracking system is filled field by field in the page.
- **Edge case.** A source with an open, documented search may be offered as an extra source of postings. It adds to browsing and never replaces it, and applying still happens in the browser.

## 4. The store is the truth

**What happened in the job search is what the store says. Every shortlisted posting and every application is recorded, with its URL, at the moment it happens.**

- **Example 1.** A find run ends with a shortlist. Each row is already a saved application in the store, so the next run starts from the store and not from a chat message.
- **Example 2.** An application becomes applied only after the site shows its confirmation.
- **Edge case.** The agent submitted a form and the run died before recording it. The marker pasted into the form and the confirmation mail let a later run match and record it. Details are in [DATA.md](DATA.md).

## 5. Never guess an answer

**An answer on a form comes from the profile or from the user. A question with no known answer stops the agent.**

- **Example 1.** "Will you now or in the future require sponsorship?" The profile says yes, by H-1B transfer. The agent answers yes.
- **Example 2.** The profile has no answer for "notice period". The agent leaves the application saved, says which answer is missing, and moves on.
- **Edge case.** A yes/no field the user never answered is unset, never false. "No sponsorship needed" as a default is a false statement on a legal question.

## 6. Act only when sure

**When the agent is not sure, it leaves things as they are and says so. A wrong action costs more than a missed one.**

- **Example 1.** Mail is filed as a rejection only when it matches a known application and plainly says so. Anything else stays where it is.
- **Example 2.** A posting that needs a clearance the user lacks is held as saved with the reason, before any form is opened.
- **Edge case.** Two applications match one mail. The agent asks the user which one, and changes neither.

## 7. The user holds the keys

**Signing in, passwords, codes, human checks, new accounts and legal consents belong to the user. The agent stops at each one unless a gate the user opened says otherwise.**

- **Example 1.** A site asks for a CAPTCHA. The agent stops and hands the page to the user.
- **Example 2.** A site wants a new account to apply. With account creation set to never, the agent holds the application as saved.
- **Edge case.** The user allowed emailed codes to be read from mail. The agent may then fetch that one code, and nothing else changes. The gates are in [PERMISSIONS.md](PERMISSIONS.md).

## 8. What code can check, code checks

**A rule that can be enforced by a tool is enforced by the tool. A skill carries only what needs judgment.**

- **Example 1.** "Applied needs a confirmation" is a check in the status tool, so a skill cannot skip it.
- **Example 2.** The profile is validated against one schema on every write, from the agent or the dashboard.
- **Edge case.** "Does this posting fit the user?" needs judgment. The skill guides it, and the tool records the score and the reason.

How a rule holds on an action that a tool of ours does not perform, such as submitting a form, is in [ENFORCEMENT.md](ENFORCEMENT.md).

## 9. The engine never names a host

**Everything a vendor needs is in its adapter. The engine, the tools and the skills work the same on every host.**

- **Example 1.** Adding a host means adding one adapter folder. No engine file changes.
- **Example 2.** A skill says "use your browser tool". The adapter tells the host which tool that is.
- **Edge case.** An engine file imports from an adapter folder. That is a defect, and a lint rule fails the build. Details are in [ADAPTERS.md](ADAPTERS.md).

## 10. One fact, one place

**Each value and each list lives in one setting, one constant or one schema. Everything else reads it.**

- **Example 1.** The profile's fields are one schema. The setup questions, the dashboard form, the validation and the reference page all come from it.
- **Example 2.** The statuses are one list that the store, the tools and the dashboard share.
- **Edge case.** A test needs a value. It reads the constant, and never repeats the literal.

## 11. Cost is a design constraint

**Each run spends the user's own plan or money, so a run reads only what it needs.**

- **Example 1.** An apply run starts as a fresh session that is given only the applications to submit, never a resumed find session with its whole history.
- **Example 2.** A find run skips a posting that is plainly off without opening it.
- **Edge case.** A long run nears its turn limit. It records what it has and stops; the store lets the next run continue.
