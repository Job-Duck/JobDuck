# Settings

Every key in `.jobduck/permissions.toml`: which modules are on, how far the agent may go alone, the schedule and feedback. What a gate is, and why these live in a file, is in [PERMISSIONS.md](../architecture/PERMISSIONS.md).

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

- **Example.** With `find = true` and `apply = false`, an agent can build a shortlist, and every apply tool refuses.
- **Edge case.** `apply = true` with `track = false`. Apply still records what it submits; only the track skill and its tools are off.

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
| `self_id` | `decline` | `decline` voluntary self-identification, or `from_profile`: the user's own answers |
| `salary_mode` | `ask` | How a pay question is answered: `ask` the user, `floor` from the profile, or `skip` when the field is optional |
| `marker` | `false` | Whether the application's id may be pasted into a free-text field |

- **Example.** `ats_accounts = "never"`: a posting that needs a new account is held as saved, with that reason.
- **Edge case.** `autonomy = "auto_after_approvals"` and nine approved so far. The tenth still asks.

## 3. `[apply.consents]`

**Each legal consent a form may ask for is its own key, `false` until the user allows it by name.**

| Key | Allows the agent to tick |
| --- | --- |
| `privacy_policy` | "I have read the privacy policy" |
| `data_retention` | "Keep my data for future roles" |
| `background_check` | "I agree to a background check" |
| `sms` | "Contact me by text message" |

- **Example.** A form requires the privacy consent and the key is `false`. The application is held, and the note names the consent.
- **Edge case.** A form asks for a consent with no key. The agent never ticks it; it holds and quotes the wording.

## 4. `[track]`

| Key | Default | Values |
| --- | --- | --- |
| `mail` | `ask` | What the agent does with matched mail: `off`, `ask` before each change, or `auto` for receipts and plain rejections |
| `interview_signals` | `ask` | `ask` before recording an interview, an assessment or an offer from mail, or `auto` |
| `follow_up_wait_days` | `5` | Working days with no reply before a follow-up is due |
| `no_response_days` | `30` | Days with no word before the agent proposes closing as no response |

- **Example.** `mail = "auto"`: a plain rejection for a known application closes it, quoting the mail.
- **Edge case.** Whatever the value, mail that does not match exactly one application is left untouched.

## 5. `[cv]`

| Key | Default | Values |
| --- | --- | --- |
| `page_limit` | `2` | The most pages a generated CV may have |

## 6. `[schedule]`

| Key | Default | Values |
| --- | --- | --- |
| `enabled` | `false` | Whether the daily run does anything |
| `time` | `"08:00"` | Local time of the run |
| `mode` | `find_only` | `find_only`, or `apply`: find, then apply to what is open |
| `timeout_minutes` | `60` | The one limit for the whole run |
| `max_turns` | `150` | The turn limit of each session |

- **Example.** `mode = "apply"` with `autonomy = "confirm_each"` runs find only: an unattended run cannot ask.
- **Edge case.** `enabled = false` while the system's job is installed. Each run is recorded as skipped.

## 7. `[feedback]`

Planned (issue: Feedback command: auto-submit workflow violations to our issue board when the user opts in). What a report holds is in [7_FEEDBACK.md](../flows/7_FEEDBACK.md).

| Key | Default | Values |
| --- | --- | --- |
| `auto_submit` | `false` | Whether a report of a violation or a defect is sent to Job Duck's issue board when it is recorded |

- **Example.** `auto_submit = false`: reports are saved on this machine and nothing is sent.
- **Edge case.** `auto_submit = true` and `gh` is signed out. Reports are kept until the user signs in or sends them by the link.

## 8. `[workspace]`

| Key | Default | Values |
| --- | --- | --- |
| `host` | Set by `jobduck init` | The host this workspace is set up for |
| `channel` | `stable` | `stable`, `rc` or `dev`: where `jobduck upgrade` looks. Planned (issue: Side-by-side binaries per channel): the binary's name fixes its channel, as [RELEASE.md](../contributing/RELEASE.md) section 1 says, and this key goes |

- **Example.** `jobduck upgrade --channel dev` rewrites `channel`.
- **Edge case.** `host` names a host with no adapter in this build. Every command that needs the host says so and names the hosts it has.
