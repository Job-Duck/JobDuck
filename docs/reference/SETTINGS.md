# Settings

Every key in `.jobduck/permissions.toml`: which modules are on, how far the agent may go alone, the schedule and feedback. What a gate is, and why these live in a file, is in [PERMISSIONS.md](../architecture/PERMISSIONS.md).

Planned (issue: Make the first-time setup comprehensive): the keys that describe the user, such as pay figures, standing answers, self-identification answers and companies to skip, move from this file into the [profile](PROFILE_FIELDS.md). This page lists the file as it is today, and marks those keys.

An unknown key in `[modules]`, `[apply]` or `[schedule]`, or a value outside the ones listed, is an error that `jobduck doctor` names. Unknown keys in `[track]` and `[cv]`, and unknown tables, are kept as written and ignored. Every default is the strictest choice.

## 1. `[modules]`

| Key | Default | Turns on |
| --- | --- | --- |
| `cv` | `false` | Writing and tailoring CVs |
| `find` | `false` | Finding postings |
| `track` | `false` | Tracking applications, mail and follow-ups |
| `apply` | `false` | Submitting applications |
| `interview` | `false` | Interview preparation and records |

- **Example.** With `find = true` and `apply = false`, an agent can build a shortlist, and every apply tool refuses.
- **Edge case.** `apply = true` with `track = false`. Apply still records what it submits; only the track skill and its tools are off.

## 2. `[apply]`: how far the agent goes alone

| Key | Default | Values |
| --- | --- | --- |
| `autonomy` | `confirm_each` | `confirm_each`: the user approves every application. `confirm_batch`: the user approves a list once. `auto_after_approvals`: the agent submits alone after enough approved ones |
| `approvals_before_auto` | `10` | How many approved applications `auto_after_approvals` waits for |
| `max_per_run` | `10` | The most applications the agent submits in one run |
| `ats_accounts` | `never` | `never`, `reuse` an account the user already has, `create` one |
| `email_codes` | `ask` | `ask` the user for a code sent by mail, or `auto_from_mail`: read it through the mail connector |
| `free_text` | `draft_for_approval` | `never` write free-text answers, `draft_for_approval`, or `auto_from_profile` |
| `cover_letter` | `only_when_required` | `only_when_required`, `never`, `always` |
| `tailor_cv` | `never` | `never` (the stock CV), `when_bottleneck` (only when the stock CV hides a must-have the profile shows), `always` |
| `uploads` | `["cv"]` | The files the agent may upload: any of `cv`, `cover_letter`, `portfolio`, `transcript` |
| `agreements` | `ask` | The one setting for the privacy policy, data processing and terms boxes. `accept`: the agent accepts these standard application agreements, or `ask` the user each time. Set in the setup wizard's Common Questions step |
| `eeo` | `decline` | `decline` every voluntary self-identification question, or `from_profile`: answer them from `[apply.self_id]` |
| `salary_mode` | `leave_blank` | How a pay question is answered: `posting_range_upper` (the upper part of the posted range, never below `salary_floor`), `fixed` (`salary_fixed_total` or `salary_fixed_base`), or `leave_blank` (blank when optional, ask when required) |
| `salary_floor` | `0` | Moves to the profile. The lowest figure `posting_range_upper` gives; `0` means unset |
| `salary_fixed_total` | `0` | Moves to the profile. The total pay `fixed` gives, and `posting_range_upper` when no range is posted; `0` means unset |
| `salary_fixed_base` | `0` | Moves to the profile. The base pay `fixed` gives when the field asks for base; `0` means unset |
| `skip_companies` | `[]` | Moves to the profile. Companies never applied to; merged with the profile's `skip_companies` |
| `marker` | `true` | Whether the application's `JobDuck-Application-Id` marker is pasted into an optional free-text field |

- **Example.** `ats_accounts = "never"`: on a site that needs a new account, the agent stops, records the application `pending` with that reason, and moves on.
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

## 5. `[apply.answers]`

**Moves to the profile.** Standing answers to recurring form questions, one string per key, such as `heard_about_us`. Empty by default; the apply skill saves a new one only after asking the user.

- **Example.** `heard_about_us = "A friend"`: every form asking how the user heard about the job gets that answer.
- **Edge case.** A demographic question with no `[apply.self_id]` key. The agent uses its entry here when there is one, else the decline option, and never saves a new one.

## 6. `[track]`

| Key | Default | Values |
| --- | --- | --- |
| `auto_apply_interview_signals` | `false` | `true` records a matched interview, assessment or offer email without asking; `false` leaves each one for the user to confirm or dismiss |

How long to wait before a follow-up is due is not a key here: `set_follow_up_wait` stores it in the database (1 to 30 business days, default 3).

Planned: these keys are not read yet.

| Key | Default | Values |
| --- | --- | --- |
| `mail` | `ask` | What the agent does with matched mail: `off`, `ask` before each change, or `auto` for receipts and plain rejections |
| `no_response_days` | `30` | Days with no word before the agent proposes closing as no response |

- **Example.** `mail = "auto"`: a plain rejection for a known application closes it, quoting the mail.
- **Edge case.** Whatever the value, mail that does not match exactly one application is left untouched.

## 7. `[cv]`

| Key | Default | Values |
| --- | --- | --- |
| `page_limit` | `2` | The most pages a generated CV may have |

## 8. `[schedule]`

| Key | Default | Values |
| --- | --- | --- |
| `enabled` | `false` | Whether the daily run does anything; `jobduck schedule install` and `remove` set it |
| `time` | `"08:00"` | Local time of the run, `HH:MM` (24-hour) |
| `mode` | `find_only` | `find_only`, or `apply`: find, then apply to what is open |
| `host` | unset | The host the run starts: `claude`, `codex` or `gemini`. Unset: the first host registered for the workspace, else `claude`. The dashboard's Agent setting writes it |

The whole run stops after 45 minutes, or the minutes `jobduck schedule run --timeout` gives; there is no key for it.

- **Example.** `mode = "apply"` with `autonomy = "confirm_each"` runs find only: an unattended run cannot ask.
- **Edge case.** `enabled = false` while the system's job is installed. Each run is recorded as skipped.

## 9. `[feedback]`

Planned (issue: Feedback command: auto-submit workflow violations to our issue board when the user opts in). What a report holds is in [7_FEEDBACK.md](../flows/7_FEEDBACK.md).

| Key | Default | Values |
| --- | --- | --- |
| `auto_submit` | `false` | Whether a report of a violation or a defect is sent to Job Duck's issue board when it is recorded |

- **Example.** `auto_submit = false`: reports are saved on this machine and nothing is sent.
- **Edge case.** `auto_submit = true` and `gh` is signed out. Reports are kept until the user signs in or sends them by the link.
