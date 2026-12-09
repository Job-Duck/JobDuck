# Settings

Every key in `.jobduck/permissions.toml`: which modules are on, how far the agent may go alone, the schedule, networking and feedback. What a gate is, and why these live in a file, is in [PERMISSIONS.md](../architecture/PERMISSIONS.md).

Planned (issue: Make the first-time setup comprehensive): the keys that describe the user, such as pay figures, standing answers, self-identification answers and companies to skip, move from this file into the [profile](PROFILE_FIELDS.md). This page lists the file as it will be.

An unknown key, or a value outside the ones listed, is an error that `jobduck doctor` names. Every default is the strictest choice.

## 1. `[modules]`

| Key | Default | Turns on |
| --- | --- | --- |
| `cv` | `false` | Writing and tailoring CVs |
| `find` | `false` | Finding postings |
| `track` | `false` | Tracking applications, mail and follow-ups |
| `apply` | `false` | Submitting applications |
| `interview` | `false` | Interview preparation and records |
| `network` | `false` | Tracking the people found for the search and every message to and from them |

- **Example.** With `find = true` and `apply = false`, an agent can build a shortlist, and every apply tool refuses.
- **Edge case 1.** `apply = true` with `track = false`. Apply still records what it submits; only the track skill and its tools are off.
- **Edge case 2.** `network = true`. Builds released before networking know only the first five keys, so they cannot read `permissions.toml` until they are upgraded. While `network` is off, Job Duck leaves the key out of the file, so every build reads it.

## 2. `[apply]`: how far the agent goes alone

| Key | Default | Values |
| --- | --- | --- |
| `autonomy` | `confirm_each` | `confirm_each`: the user approves every application. `confirm_batch`: the user approves a list once. `auto_after_approvals`: the agent submits alone after enough approved ones |
| `approvals_before_auto` | `10` | How many approved applications `auto_after_approvals` waits for |
| `max_per_run` | `10` | The cap on applications in one run |
| `ats_accounts` | `never` | `never`, `reuse` an account the user already has, `create` one |
| `email_codes` | `ask` | `ask` the user for a code sent by mail, or `auto_from_mail`: read it through the mail connector |
| `free_text` | `draft_for_approval` | `never` write free-text answers, `draft_for_approval`, or `auto_from_profile` |
| `cover_letter` | `never` | `never`, `when_required`, `always` |
| `tailor_cv` | `never` | `never`, `when_required`, `always` |
| `agreements` | `ask` | The one setting for the privacy policy, data processing and terms boxes. `accept`: the agent accepts these standard application agreements, or `ask` the user each time. Set in the setup wizard's Common Questions step |
| `eeo` | `decline` | `decline` every voluntary self-identification question, or `from_profile`: answer them from `[apply.self_id]` |
| `salary_mode` | `ask` | How a pay question is answered: `ask` the user, `floor` from the profile, or `skip` when the field is optional |
| `marker` | `false` | Whether the application's id may be pasted into a free-text field |

- **Example.** `ats_accounts = "never"`: a posting that needs a new account is held as saved, with that reason.
- **Edge case.** `autonomy = "auto_after_approvals"` and nine approved so far. The tenth still asks.

## 3. `[apply.consents]`

**Each legal consent beyond the standard agreements is its own key, `false` until the user allows it by name.** The privacy policy, data processing and terms boxes are not here: `agreements` (section 2) is the one setting for them. An older file's `privacy_policy` and `terms` keys still read: both `true` with no `agreements` reads as `agreements = "accept"`, and the next write drops them.

| Key | Allows the agent to tick |
| --- | --- |
| `arbitration` | "I agree to resolve disputes by arbitration" |
| `background_check` | "I agree to a background check" |
| `e_signature` | "I agree to sign electronically" |
| `marketing_opt_in` | "Send me news and job alerts" |

- **Example.** A form requires consent to a background check and `background_check` is `false`. The application is held, and the note names the consent.
- **Edge case.** A form asks for a consent with no key. The agent never ticks it; it holds and quotes the wording.

## 4. `[apply.self_id]`

**The user's answers to the voluntary self-identification questions US application forms ask, stored as stable ids.** The dashboard's US Application Form page sets them; every one defaults to `decline`. They stay on this computer, and the agent uses them only to fill in the same questions on application forms.

| Key | Default | Values |
| --- | --- | --- |
| `gender` | `decline` | `male`, `female` |
| `race` | `decline` | `american_indian_or_alaskan_native`, `asian`, `black_or_african_american`, `hispanic_or_latino`, `native_hawaiian_or_other_pacific_islander`, `white`, `two_or_more_races` |
| `veteran_status` | `decline` | `veteran`: one or more of the classifications of a protected veteran, `not_veteran` |
| `disability_status` | `decline` | `yes`: has or previously had a disability, `no` |

- **Example.** `race = "asian"` and the form asks "Race" with an option "Asian". The agent picks it.
- **Edge case.** The form has no option that means the stored answer, or the answer is missing. The agent picks the form's decline option and never stops to ask.

## 5. `[track]`

| Key | Default | Values |
| --- | --- | --- |
| `mail` | `ask` | What the agent does with matched mail: `off`, `ask` before each change, or `auto` for receipts and plain rejections |
| `interview_signals` | `ask` | `ask` before recording an interview, an assessment or an offer from mail, or `auto` |
| `follow_up_wait_days` | `5` | Working days with no reply before a follow-up is due |
| `no_response_days` | `30` | Days with no word before the agent proposes closing as no response |

- **Example.** `mail = "auto"`: a plain rejection for a known application closes it, quoting the mail.
- **Edge case.** Whatever the value, mail that does not match exactly one application is left untouched.

## 6. `[cv]`

| Key | Default | Values |
| --- | --- | --- |
| `page_limit` | `2` | The most pages a generated CV may have |

## 7. `[schedule]`

| Key | Default | Values |
| --- | --- | --- |
| `enabled` | `false` | Whether the daily run does anything |
| `time` | `"08:00"` | Local time of the run |
| `mode` | `find_only` | `find_only`, or `apply`: find, then apply to what is open |
| `timeout_minutes` | `60` | The one limit for the whole run |
| `max_turns` | `150` | The turn limit of each session |

- **Example.** `mode = "apply"` with `autonomy = "confirm_each"` runs find only: an unattended run cannot ask.
- **Edge case.** `enabled = false` while the system's job is installed. Each run is recorded as skipped.

## 8. `[network]`

**How fast the user reaches out to people, and how long a request waits for a reply.** Each bound and default is a named constant in `src/engine/permissions/permissions.ts`.

| Key | Default | Values |
| --- | --- | --- |
| `daily_send_cap` | `10` | A whole number from 1 to 50: the most connection requests and first messages logged as sent on one local calendar day |
| `no_reply_days` | `14` | A whole number from 1 to 90: days after the last request with no reply before the contact is due to be marked no reply |
| `send_mode` | `approve_each` | `approve_each`: the agent sends an intro only after the user's OK on that exact text. `full_auto`: the agent sends each drafted intro without asking, still within `daily_send_cap` and one intro per person. Reads as `approve_each` when missing or unrecognised (such as `"auto"`, `"FULL_AUTO"`, `true` or a mode from a newer build), so the rest of the file still loads; a write from the dashboard refuses an unknown value. Only the Send Mode select or an explicit `send_mode = "full_auto"` turns full auto on: no `[apply] autonomy` value or settings preset changes it. Left out of the file at its default, so a build from before it still reads the file; written only as `full_auto` |

- **Example.** `daily_send_cap = 10` and ten messages already logged as sent today. The eleventh is refused until tomorrow, local time.
- **Edge case.** A contact replies on day 15, after it was listed as due. The reply moves it to replied, so it is no longer listed.
- **Edge case.** The user hand-edits `send_mode = "auto"`. It reads as `approve_each`, so every intro still waits for the user's OK.
- **Edge case.** The user switches `send_mode` to `full_auto` after hearing the first LinkedIn terms notice. `get_network_status` owes the full-auto notice once more before the agent sends without asking.

## 9. `[feedback]`

Planned (issue: Feedback command: auto-submit workflow violations to our issue board when the user opts in). What a report holds is in [7_FEEDBACK.md](../flows/7_FEEDBACK.md).

| Key | Default | Values |
| --- | --- | --- |
| `auto_submit` | `false` | Whether a report of a violation or a defect is sent to Job Duck's issue board when it is recorded |

- **Example.** `auto_submit = false`: reports are saved on this machine and nothing is sent.
- **Edge case.** `auto_submit = true` and `gh` is signed out. Reports are kept until the user signs in or sends them by the link.

## 10. `[workspace]`

| Key | Default | Values |
| --- | --- | --- |
| `host` | Set by `jobduck init` | The host this workspace is set up for |

- **Example.** `host = "claude"`: commands that need the host use the Claude Code adapter.
- **Edge case.** `host` names a host with no adapter in this build. Every command that needs the host says so and names the hosts it has.
