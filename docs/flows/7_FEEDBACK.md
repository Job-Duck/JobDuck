# 7. Feedback

From a violation or a defect on the user's machine to an issue on Job Duck's board, sent only when the user opted in. How a violation is detected is in [ENFORCEMENT.md](../architecture/ENFORCEMENT.md).

Planned (issue: Feedback command: auto-submit workflow violations to our issue board when the user opts in): everything on this page.

```mermaid
flowchart TD
    V["The engine records a violation or a defect"] --> L["Saved in the store as a report"]
    L --> O{"Did the user opt in?"}
    O -- no --> K["Kept on this machine; `jobduck feedback` lists it"]
    O -- yes --> G{"Is `gh` installed and signed in?"}
    G -- no --> P["Kept; `jobduck feedback` prints a prefilled link"]
    G -- yes --> F{"An open issue with this fingerprint?"}
    F -- yes --> R["Add a reaction to it"]
    F -- no --> N["Open a new issue from the user's own account"]
```

## 1. Two kinds of report

**A violation is the agent acting against a gate. A defect is Job Duck itself failing. Nothing else is reported.**

| Kind | What it is | Example |
| --- | --- | --- |
| Violation | A call a hook denied, or a record with no permit behind it | An application recorded as applied with no submit permit |
| Defect | A tool or a command that ends in an internal error | The record tool throws while saving a posting |

- **Example.** A refusal the agent obeyed is no violation, as [ENFORCEMENT.md](../architecture/ENFORCEMENT.md) says, so no report is made.
- **Edge case.** The agent says in the conversation that it broke a rule. Its own account is no source: a report comes from the engine's record only.

## 2. The engine records it first, on this machine

**Every report is saved in the store when it happens, whether or not anything is ever sent.**

- **Example.** `jobduck feedback` lists the reports with their state: kept, sent, or matched to an open issue.
- **Edge case.** The same violation happens ten times in one run. It is one report with a count.

## 3. A report is a fixed template with no free text

**A report is built from listed values only. Nothing the agent wrote and nothing about the user can be in it, because no field can hold it.**

| A report holds | A report never holds |
| --- | --- |
| The rule: which gate, and the setting it had | A company, a posting or its URL |
| The tool that was called, and the skill that was running | A value from the profile or an answer on a form |
| The kind of record, such as "applied with no permit" | Mail, a CV or any file's path |
| The host and its version | The user's name, account or machine name |
| Job Duck's version and the operating system | Anything the agent wrote |
| For a defect: the error's name and where in Job Duck's code it rose | The error's message, which may quote data |

- **Example.** "Violation: `record_application` as applied with no submit permit. Gate: `autonomy`, set to `confirm_each`. Skill: apply. Host: Claude Code. Job Duck: 0.4.0. macOS."
- **Edge case.** A new value would help debugging but could hold personal data, such as the site's name. It stays out; the user can add it by hand to the issue.

## 4. Sending is off until the user turns it on

**Setup asks once whether reports may be sent. The answer is the `auto_submit` setting, and its default is off.**

- **Example 1.** Off: every report stays on the machine, and Job Duck makes no call.
- **Example 2.** On: a report is sent when it is recorded, and `jobduck feedback show` prints exactly what was sent.
- **Edge case.** The user wants to send one report and stay opted out. `jobduck feedback send <id>` sends that one after showing it.

The setting is in [SETTINGS.md](../reference/SETTINGS.md), and the command in [CLI.md](../reference/CLI.md).

## 5. A report is filed from the user's own account

**Job Duck runs no server. A report becomes an issue on Job Duck's public board through the `gh` program, signed in as the user.**

- **Example.** With `gh` signed in, the issue is opened under the user's GitHub name, with the label for its kind.
- **Edge case.** `gh` is missing or signed out. The report is kept, and `jobduck feedback` prints a link that opens the board's issue form with the report filled in.

Issues on the board are public, and the user's GitHub name is on each one they file. Setup says so before it asks.

## 6. One issue per fingerprint

**A report's fingerprint is its rule, its tool and Job Duck's version. A fingerprint with an open issue gets a reaction, never a second issue.**

- **Example.** Fifty users hit the same violation on one version. The board shows one issue with fifty reactions.
- **Edge case.** The issue was closed as fixed and the violation happens on a newer version. The version is part of the fingerprint, so a new issue opens.

## 7. A report never changes the run

**Recording and sending a report happen beside the work. A report that cannot be sent is kept and tried again later.**

- **Example.** GitHub is unreachable. The run carries on, and the report stays in the store as kept.
- **Edge case.** An unattended run records a violation. It is sent only when the user had already opted in; a run never opts in for the user.
