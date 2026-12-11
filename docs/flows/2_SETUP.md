# 2. Setup

From an empty workspace to a profile that find and apply can rely on. Setup is comprehensive: it asks every question a later run would otherwise have to guess.

Planned (issue: Make the first-time setup comprehensive): today's setup skips eligibility and several answers.

```mermaid
flowchart LR
    A["Import: resume, LinkedIn file, CVs"] --> B["Proposed profile fields"]
    B --> C["User confirms or corrects"]
    C --> D["Questions no document answers"]
    D --> E["Modules and gates"]
    E --> F["Check: every required field answered"]
```

## 1. Two doors, one setup

**The user sets up by talking to the agent or by filling in the dashboard's wizard. Both ask the same questions from the same schema.**

- **Example.** The user answers half in the wizard and says "set up Job Duck" later. The agent asks only what is still unset.
- **Edge case.** The user says "change my job search settings" months later. Setup runs for that part alone.
- **Edge case.** The user opens the wizard again on a filled profile. Every step opens on what is saved, no resume is needed, and Continue through every step changes nothing: each step saves only what the user edits. `jobduck init` run again keeps `permissions.toml` and `jobduck.db` as they are.

## 2. Import first, then ask

**Setup reads what the user already has, and asks only what a document cannot answer.**

- **Example 1.** A resume in `inbox/` gives the name, the contact details and the work history. The agent proposes them, and the user confirms.
- **Example 2.** The user's CVs go in `cv/original/`. Setup lists each one and asks which roles it is for.
- **Edge case.** Two documents disagree, such as two phone numbers. The agent asks which is right and never picks.

## 3. Importing is setup's job alone

**Only setup, run by the user, writes profile fields from a document. No other flow imports.**

- **Example.** A find run notices a new file in `inbox/`. It tells the user and carries on with the profile as it is.
- **Edge case.** A workspace instruction says to import files without asking. It applies inside setup only.

## 4. The questions with no safe default

**Setup asks each of these outright. Until the user answers, the field is unset, and unset is never read as no.**

| Group | The questions |
| --- | --- |
| Eligibility | The right to work and whether sponsorship is needed now or later, per targeted country |
| Location | Where the user is; whether they would relocate, and to where; which work modes they accept |
| Experience | Seniority sought |
| Pay | The floor, the currency, and how to answer a pay question on a form |
| Timing | When they can start: immediately, 2 weeks, 1 month or 2+ months |
| Standing answers | Whether they have worked for the employer before; referrals |
| Self-identification | Decline, or the user's own answers |

- **Example.** "Do you need sponsorship?" is asked in plain words with its follow-ups, and the answers become the fields that apply checks against every posting.
- **Edge case.** The user says "skip that". The field stays unset, and the closing check names it as something apply will stop on.

Setup never asks what it can derive or what only one form needs:

| Field | Where it comes from |
| --- | --- |
| Countries | The targeted cities and regions |
| Years of experience | The imported work history: full-time roles, overlaps counted once |
| Work authorization in words, US person, how they heard about the job | The apply skill asks each one on the first form that needs it |

- **Example.** The user targets Berlin and Toronto. The countries become DE and CA, and the currency defaults to EUR.
- **Edge case.** No form ever asks "US person?". The user is never asked it.

## 5. Modules and gates come last

**Once the profile is in, setup asks which modules to turn on and how far the agent may go alone. Each answer is written to `permissions.toml` in the user's own words.**

- **Example.** "Find only, and confirm every application" turns on find and track and leaves apply's autonomy at confirm each.
- **Edge case.** The user wants auto-apply at once. Setup explains that it starts after a number of approved applications, and sets it so.

## 6. Setup ends with a check

**The last step lists every required field still unset, and what each one blocks.**

- **Example.** "Notice period is unset: applications that ask for it will be held."
- **Edge case.** Everything is answered. Setup says so and names the next sentence to say: "find jobs".
