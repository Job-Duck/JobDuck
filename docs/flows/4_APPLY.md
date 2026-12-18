# 4. Apply

From an approved shortlist to submitted applications, each one recorded. The gates this flow stops at are in [PERMISSIONS.md](../architecture/PERMISSIONS.md), and how each is made to hold is in [ENFORCEMENT.md](../architecture/ENFORCEMENT.md).

```mermaid
flowchart TD
    A["The applications to submit, from the store"] --> B{"Eligible, by the profile?"}
    B -- no --> H["Hold: saved, 'Not submitted: reason'"]
    B -- yes --> C["Open the form in the browser"]
    C --> D{"A gate: sign-in, account, human check?"}
    D -- yes --> H
    D -- no --> E["Fill from the profile, upload the CV"]
    E --> F{"Every answer known?"}
    F -- no --> H
    F -- yes --> G{"Approval needed?"}
    G -- yes --> U["Show the user, wait"]
    U --> S
    G -- no --> S["Submit"]
    S --> R["Site confirms: record applied"]
```

## 1. Start from the store, in a fresh session

**An apply run is given the applications to submit and nothing else. It does not resume the find run that made them.**

- **Example.** The user approves rows 1, 3 and 5. The run reads those three saved applications, with their URLs and CVs.
- **Edge case.** An application held on an earlier run still carries `Not submitted:`. It is left out until the user asks for it again or its reason is fixed.
- **Edge case.** An application held pending on a question is resumed once that question has an answer: the user answered it on the dashboard, the setting an older hold key stands for is set (`accommodations` → `[apply] interview_accommodations`, `knows_employee` → `[apply] knows_employee`), or a rule in the apply skill's form questions derives it (how the user heard about the job, a blank middle name, which email or phone to use for updates; `RULE_ANSWERED_KEYS` in `src/engine/applications/pending-reasons.ts`). An application an earlier run held on a skill proposal is resumed and answered from the profile: from the skill once it is accepted, else no, a rejected skill included. The run also re-reads each remaining hold against the current rules, such as an essay while free text is answered from the profile, and resumes the ones they now answer.

## 2. Check eligibility before the form

**The posting's stated requirements are read against the profile first. A mismatch holds the application before any field is filled.**

- **Example.** "US citizens only" and a profile that says otherwise: held, with the reason.
- **Edge case.** The site itself says it cannot put the user forward. The application is held with that reason, and no other route is tried.

## 3. One CV, chosen by the role, uploaded as it is

**The run uploads the CV the profile lists for the posting's kind of role, unchanged.**

- **Example.** A forward-deployed role gets the user's forward-deployed CV.
- **Edge case.** Tailoring is switched on. The cv skill writes a new file to `cv/generated/` from accepted facts only, and that file is uploaded.
- **Edge case.** Fewer than three accepted facts (`MIN_FITTING_FACTS` in the cv skill) fit the posting. The cv skill writes no CV and records the application's `match_score` and `poor_fit_reason`. The run skips the posting, lists it in its report, and later runs skip it too.
- **Edge case.** A role has no accepted fact that fits the posting. The tailored CV shows it by its title and dates only, and the cv skill says so; when the role has no accepted fact at all, the agent offers to augment it.

## 4. Fill from the profile, and stop at the unknown

**Every field is answered from the profile. A question with no answer there holds the application and names the question.**

- **Example 1.** Name, contact, links, work authorization, sponsorship, relocation and start date are filled straight from their fields.
- **Example 2.** "Why do you want to work here?" With free text set to draft, the agent writes a draft from the profile and the posting, and the user approves it before submit.
- **Edge case.** The form asks about a skill the profile's accepted skills do not show ("5+ years of Go?"). The user curates that skill set with the augment skill, so the agent answers no (or 0 years), proposes nothing, holds nothing, and lists the company and skill in the run's report.
- **Edge case.** The form asks about something the user did that no accepted fact shows ("Have you managed a team?"). The agent saves it as a proposed fact and holds the application on that proposal until the user accepts or archives it on the dashboard.
- **Edge case.** A drop-down has no option that matches the profile's answer. The agent picks nothing, holds the application and quotes the options.
- **Edge case.** The form emails a verification code. Under `email_codes = "auto_from_mail"` the agent reads that one code with the host's mail tool and types it; once the form accepts it, the agent moves that one message to Trash, so used codes do not pile up in the Inbox. A rejected code is a stop and trashes nothing; a mail tool that cannot trash leaves the message, and the run goes on and names it in its report.

## 5. The site's shape does not change the rules

**Sites differ in shape: one page, a wizard of many steps, a parsed resume to correct, a one-click apply, an introduction through a recruiter. The same rules hold on each.**

| Shape | What the agent watches for |
| --- | --- |
| One page | Required fields below the fold |
| A wizard | A review step before the final submit |
| A parsed resume | Wrong parsed values, corrected from the profile |
| One-click apply | Which CV and which answers the site already holds |
| An apply link to another site | The second site's own gates |

- **Example.** A wizard's last step lists every answer. The agent checks it against the profile before submitting.
- **Edge case.** One-click apply would send a CV the user did not choose for this role. The agent swaps it, or holds when it cannot.

## 6. Approval follows the user's setting

**By default the user confirms each application before submit. The setting may widen that to a batch, or to none after enough approved ones.**

- **Example.** The agent shows the filled form's answers in a short list and waits for yes.
- **Edge case.** The user is away and the run is unattended. Anything that needs approval is held as saved, ready for the user's next session.

## 7. Applied means confirmed

**The application becomes applied only when the site shows its confirmation. It records the exact CV submitted (`cv_id`) and how it went in, each in its own field: `applied_via`, `approval`, `approved_at`, `confirmation_url` and `confirmation_ref`. The note is left for what the user should double-check.**

- **Example.** Applied through Greenhouse with the tailored Acme CV: `cv_id` names that CV, `applied_via` is `greenhouse`, `approval` is `confirm_each: as filled`, and `confirmation_url` is the thank-you page. The dashboard's application panel shows these rows and the CV itself, with the bullets it used.
- **Edge case.** Submit returns an error or a blank page. The application stays saved, with what was seen, for the user to check.

## 8. The run ends with a table

**One row per application: applied with its confirmation, or saved with its reason. Then what waits on the user.**

- **Example.** "3 applied, 2 held: one needs a new account, one asks for a notice period your profile lacks."
- **Edge case.** The cap on applications per run is reached. The rest stay saved, untouched, for the next run.
- **Edge case.** The user set a submission goal, say 100. The run asks nothing until it reaches 100 submissions or runs out of postings: every application it cannot finish alone is held pending and does not count, and the next posting takes its place.
- **Edge case.** The user gave posting links or application ids instead of a number. The run works on those only, never searches for more, holds the ones it cannot finish, and reports.
