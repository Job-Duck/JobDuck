# Settings

Every key in `.jobduck/settings.toml`: which modules are on, how far the agent may go alone, the job sites find searches, the schedule, networking and feedback. What a gate is, and why these live in a file, is in [PERMISSIONS.md](../architecture/PERMISSIONS.md).

Planned (issue: Make the first-time setup comprehensive): the keys that describe the user, such as pay figures, standing answers, self-identification answers and companies to skip, move from this file into the [profile](PROFILE_FIELDS.md). This page lists the file as it is today, and marks those keys.

Older binaries named this file by its earlier name (`LEGACY_SETTINGS_FILE` in `src/engine/common/paths.ts`). The first read in a home that holds only the earlier file renames it to `settings.toml`, content unchanged. When both exist, `settings.toml` wins and the earlier file is left alone: `jobduck doctor` warns about it and says to delete it after checking. `jobduck doctor` also warns about any stable, rc, dev or local binary on `PATH` older than itself, since it still reads only the earlier name and would run on default settings, and names the `upgrade` command for each.

Only a file that is not valid TOML is an error. An unknown key is ignored. A value outside the ones listed, such as one written by a newer version, reads as that key's default: `jobduck doctor` shows a `warn` naming the key, the value and the default used, the MCP server logs the same line to stderr, and the next save keeps the stored value unless the user changes that setting. The dashboard refuses to save an unknown key or a value outside the ones listed. Every module starts off; once on, the `[apply]` and `[track]` defaults are the Full Auto mode (section 10).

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
- **Edge case 2.** `network = true`. Builds released before networking know only the first five keys, so they cannot read `settings.toml` until they are upgraded. While `network` is off, Job Duck leaves the key out of the file, so every build reads it.

## 2. `[apply]`: how far the agent goes alone

| Key | Default | Values |
| --- | --- | --- |
| `autonomy` | `auto` | `auto`: the agent submits with no approval. `confirm_each`: the user approves every application. `confirm_batch`: the user approves a list once. `auto_after_approvals`: the agent submits alone after enough approved ones |
| `approvals_before_auto` | `10` | How many approved applications `auto_after_approvals` waits for |
| `max_per_run` | `50` | The cap on applications in one run |
| `reapply_after_days` | `90` | Days after an application closed as `deny_by_employer`, `deny_by_candidate` or `no_response` before its role can be applied to again; `accepted` never reopens |
| `skill_years` | `since_first_use` | How a "N+ years of Python" question about a skill is answered, from the `years` that `list_profile_skills` returns for each skill, so the agent never re-reads the CV. `since_first_use`: whole years from the skill's `since` (`YYYY` or `YYYY-MM`, set when the resume or LinkedIn is scanned and editable on the CVs page, Skills tab) to today, rounded down; a bare year counts from January and a future one gives 0. `overall`: the profile's `years_experience` for every skill, for a CV that leaves out older roles. A skill with no `since` falls back to `years_experience`; with neither, `years` is null and the agent asks. Set on Settings → Applying, Years Of A Skill |
| `ats_accounts` | `reuse` | `never`, `reuse` an account the user already has, `create` one |
| `email_codes` | `auto_from_mail` | `ask` the user for a code sent by mail, or `auto_from_mail`: read it through the mail connector |
| `free_text` | `auto_from_profile` | `never` write free-text answers, `draft_for_approval`, or `auto_from_profile`. Also governs essay questions ("Why Acme?"): `auto_from_profile` writes and submits them, saving a copy to `drafts/`; `draft_for_approval` holds the application for approval of the draft; `never` stops. A form that forbids or detects AI help always stops |
| `cover_letter` | `only_when_required` | `only_when_required`, `never`, `always` |
| `tailor_cv` | `when_bottleneck` | `never`, `when_bottleneck`: only when the stock CV hides a must-have, `always` |
| `approve_tailored_cv` | `true` | `true`: a CV the agent tailored is submitted only after the user approves it on the dashboard CVs page (`get_cv` reports `approval_required`); an edit after approval is a new CV that needs its own approval. `false`: a tailored CV is submitted without approval. Unset reads `true`. Set on Settings → Applying; no mode changes it |
| `uploads` | `["cv", "cover_letter"]` | Any of `cv`, `cover_letter`, `portfolio`, `transcript` |
| `agreements` | `accept` | The one setting for the privacy policy, data processing and terms boxes. `accept`: the agent accepts these standard application agreements, or `ask` the user each time. Set in the setup wizard's Common Questions step |
| `eeo` | `from_profile` | `decline` every voluntary self-identification question, or `from_profile`: answer them from `[apply.self_id]` |
| `salary_mode` | `match_scaled` | How a pay question is answered. `match_scaled`: inside the posted range by the application's `match_score`, `low + (high − low) × match_score / 100` rounded to the nearest 1,000 (90% on 200k–250k gives 245k); a single posted number as is; the profile's `pay_floor` when nothing is posted; never below `pay_floor`; in the posting's currency and period, converted at 2,080 hours a year. `fixed`: `salary_fixed_total` or `salary_fixed_base`. `leave_blank`: blank when optional, ask when required. A home with no `salary_mode` reads `match_scaled`; a file that sets one keeps it. An older file's `posting_range_upper` reads as `match_scaled`, and its `salary_floor` is ignored and dropped on the next write: the profile's `pay_floor` is the floor. Whatever number is entered is stored as the application's `salary_asked` |
| `marker` | `false` | Whether the application's id may be pasted into a free-text field |
| `interview_accommodations` | `"No"` | Free text typed into "Do you need accommodations for interviews?", e.g. `"Yes, a quiet room"`. Set on Settings → Applications, Form Answers; no mode changes it |
| `knows_employee` | `"No"` | Free text typed into "Do you know or are you related to anyone who works here?". Set on Settings → Applications, Form Answers; no mode changes it |

- **Example.** `ats_accounts = "never"` (Hands-On): a posting that needs a new account is held as saved, with that reason.
- **Edge case.** `autonomy = "auto_after_approvals"` and nine approved so far. The tenth still asks.
- **Example.** `skill_years = "since_first_use"`, Python with `since = "2019-06"`, asked in 2026-03: "6+ years of Python?" answers Yes (6 years). With `skill_years = "overall"` and `years_experience = 12`, the same question reads 12 years.
- **Edge case.** `skill_years = "since_first_use"` and a skill with no `since`: its `years` is the profile's `years_experience`, as under `overall`.

## 3. `[apply.consents]`

**Each legal consent beyond the standard agreements is its own key.** Each defaults to `true`, as in Full Auto; `false` makes the agent stop and ask. The privacy policy, data processing and terms boxes are not here: `agreements` (section 2) is the one setting for them. An older file's `privacy_policy` and `terms` keys still read: both `true` with no `agreements` reads as `agreements = "accept"`, and the next write drops them.

| Key | Allows the agent to tick |
| --- | --- |
| `arbitration` | "I agree to resolve disputes by arbitration" |
| `background_check` | "I agree to a background check" |
| `e_signature` | "I agree to sign electronically" |
| `marketing_opt_in` | "Send me news and job alerts" |

- **Example.** A form requires consent to a background check and `background_check` is `false`. The application is held, and the note names the consent.
- **Edge case.** A form asks for a consent with no key. The agent never ticks it; it holds and quotes the wording.

## 4. `[apply.self_id]`

**The user's answers to the voluntary self-identification questions US application forms ask, stored as stable ids.** The dashboard's Form Answers card (Settings, **Applications**) and the welcome wizard's US Application Form step set them; every one defaults to `decline`. They stay on this computer, and the agent uses them only to fill in the same questions on application forms.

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
| `mail_account` | `""` (not set) | The Applications page's mail account: the address Sort Mail, interview mail and follow-up drafts act from. The agent checks the signed-in mailbox against it with `check_account` before it moves mail or writes a draft; while it is blank those features are blocked. The dashboard's **Mail Account**, under Settings → Applications → Email Tracking |

How long to wait before a follow-up is due is not a key here: `set_follow_up_wait` stores it in the database (1 to 30 business days, default 3).

Planned: these keys are not read yet.

| Key | Default | Values |
| --- | --- | --- |
| `auto_apply_interview_signals` | `true` | Record matched interview, assessment and offer emails without asking; `false` leaves each waiting on the Applications tab |
| `mail` | `ask` | What the agent does with matched mail: `off`, `ask` before each change, or `auto` for receipts and plain rejections |
| `no_response_days` | `30` | Days with no word before the agent proposes closing as no response |

- **Example.** `mail = "auto"`: a plain rejection for a known application closes it, quoting the mail.
- **Edge case.** Whatever the value, mail that does not match exactly one application is left untouched.

## 7. `[cv]`

The dashboard writes these from Settings, **CVs** (or the CVs page's **Settings** button). The cv skill reads them with `get_settings`.

| Key | Default | Values |
| --- | --- | --- |
| `page_limit` | `2` | The most pages a generated CV may have: `1`, `2` or `3` |
| `section_order_mode` | `agent` | `agent`: the cv skill picks the section order for each posting and names its reason in the CV's label; `rules`: the first matching `[[cv.order_rules]]`, else `section_order` |
| `section_order` | `["summary", "experience", "education", "skills", "projects"]` | The default order: each of `summary`, `experience`, `education`, `skills` and `projects` exactly once |
| `[[cv.order_rules]]` | none | Each rule has `title_keywords`, a non-empty list of words, and `order`, a list shaped like `section_order` |
| `augment_experience` | `true` | The augment skill's Experience part, which breaks each role into facts a CV picks its bullets from |
| `augment_skills` | `true` | The augment skill's Skills part, which researches the target titles' postings and proposes skills; `propose_skills` refuses while it is `false` |

The two `augment_` keys sit under **Profile Augmentation** on the Settings CVs tab (also behind the Settings button on the CVs page), and apply only while the `cv` module is on. A value that is not a boolean reads as `true`, with a warning. Only skills the user accepts on the CVs page's **Skills** tab (or in chat) reach a CV.

A rule matches when the posting title contains one of its `title_keywords`, ignoring case. The first matching rule wins. The `create_cv` parts follow the chosen order, so a saved CV keeps it.

- **Example.** With `section_order_mode = "rules"` and a rule of `title_keywords = ["scientist"]` and `order = ["summary", "education", "experience", "projects", "skills"]`, a CV for "Research Scientist" puts education before experience. A CV for "Data Engineer" uses `section_order`.
- **Edge case.** A rule with no keywords, or an order that misses or repeats a section, makes the whole `order_rules` list read as empty, with a warning. The next save keeps the stored rules unless the user changes them.

## 8. `[schedule]`

| Key | Default | Values |
| --- | --- | --- |
| `enabled` | `false` | Whether the daily run does anything; `jobduck schedule install` and `remove` set it |
| `time` | `"08:00"` | Local time of the run, `HH:MM` (24-hour) |
| `mode` | `find_only` | `find_only`, or `apply`: find, then apply to what is open |
| `timeout_minutes` | `60` | The one limit for the whole run |
| `max_turns` | `150` | The turn limit of each session |
| `sort_mail` | `false` | Whether the daily run also sorts job mail with the sort-mail skill, once at its end. The dashboard's **Sort Mail Daily** switch, under Settings → Applications → Email Tracking |
| `host` | unset | The host the run starts: `claude`, `codex` or `gemini`. Unset: the first host registered for the workspace, else `claude`. The dashboard's Agent setting writes it |

- **Example.** `mode = "apply"` with `autonomy = "confirm_each"` runs find only: an unattended run cannot ask.
- **Edge case.** `enabled = false` while the system's job is installed. Each run is recorded as skipped.
- **Example.** `sort_mail = true`: after find, or after apply in apply mode, the run sorts the Inbox through the agent's mail connector. The sort's result never changes the run's exit code.
- **Edge case.** The agent has no mail connector, or it is not signed in. The sort is recorded as "no mail tool" with the connector's state, for example `claude.ai Gmail: needs-auth`, and the rest of the run is unaffected.

## 8. `[network]`

**How fast the user reaches out to people, and how long a request waits for a reply.** Each bound and default is a named constant in `src/engine/settings/settings.ts`.

| Key | Default | Values |
| --- | --- | --- |
| `daily_send_cap` | `10` | A whole number from 1 to 50: the most connection requests and first messages logged as sent on one local calendar day |
| `no_reply_days` | `14` | A whole number from 1 to 90: days after the last request with no reply before the contact is due to be marked no reply |
| `send_mode` | `approve_each` | `approve_each`: the agent sends an intro only after the user's OK on that exact text. `full_auto`: the agent sends each drafted intro without asking, still within `daily_send_cap` and one intro per person. Reads as `approve_each` when missing or unrecognised (such as `"auto"`, `"FULL_AUTO"`, `true` or a mode from a newer build), so the rest of the file still loads; a write from the dashboard refuses an unknown value. Only the Send Mode select or an explicit `send_mode = "full_auto"` turns full auto on: no `[apply] autonomy` value or settings preset changes it. Left out of the file at its default, so a build from before it still reads the file; written only as `full_auto` |

| `mail_account`, `linkedin_account`, `x_account` | not set | The Networking page's accounts: the mail address, the LinkedIn profile URL and the X handle intros go out from. They may differ from `[track] mail_account`. Before each send the agent checks the signed-in account on that channel with `check_account`; a channel whose account is not set is blocked. Left out of the file while blank. The dashboard's **Mail Account**, **LinkedIn Profile** and **X Handle**, under Settings → Networking |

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

## 10. Modes

**A mode is a preset over the `[apply]` and `[track]` settings below.** Picking one in the Mode card, at the top of Settings → Applications and of the Applications page's Settings sheet, writes its values into the draft, and the Save bar saves them. No mode key is stored: the dashboard shows the mode whose every value matches, else Custom. A new home starts as Full Auto. The modes are `SETTINGS_MODES` in `src/engine/settings/modes.ts`.

| Setting | Full Auto | Balanced | Hands-On |
| --- | --- | --- | --- |
| `apply.autonomy` | `auto` | `auto_after_approvals`, with `approvals_before_auto = 10` | `confirm_each` |
| `apply.max_per_run` | `50` | `25` | `10` |
| `apply.ats_accounts` | `reuse` | `reuse` | `never` |
| `apply.email_codes` | `auto_from_mail` | `auto_from_mail` | `ask` |
| `apply.salary_mode` | `match_scaled` | `match_scaled` | `leave_blank` |
| `apply.free_text` | `auto_from_profile` | `auto_from_profile` | `draft_for_approval` |
| `apply.cover_letter` | `only_when_required` | `only_when_required` | `only_when_required` |
| `apply.tailor_cv` | `when_bottleneck` | `when_bottleneck` | `always` |
| `apply.uploads` | `["cv", "cover_letter"]` | `["cv", "cover_letter"]` | `["cv"]` |
| `apply.agreements` | `accept` | `accept` | `ask` |
| `apply.consents.background_check`, `e_signature` | `true` | `true` | `false` |
| `apply.consents.arbitration` | `true` | `false` | `false` |
| `apply.consents.marketing_opt_in` | `true` | `false` | `false` |
| `apply.eeo` | `from_profile` | `decline` | `decline` |
| `track.auto_apply_interview_signals` | `true` | `true` | `false` |

No mode touches `approve_tailored_cv`, `skip_companies`, `reapply_after_days`, `skill_years`, `[apply.answers]`, `[apply.self_id]`, `marker`, `interview_accommodations`, `knows_employee`, `[schedule]`, `[cv]`, `[find]` or `[modules]`. In every mode, CAPTCHAs, passwords, questions only the user can answer and a posting that refuses sponsorship stop for the user.

- **Example.** A Balanced home sets `max_per_run = 30`. The dashboard shows Custom until a mode is picked again.
- **Edge case.** `uploads = ["cover_letter", "cv"]` still matches Full Auto: the order of uploads does not count.

## 11. `[find]`

The dashboard writes it from Settings, **Jobs** (or the Jobs page's **Settings** button), shown while the find module is on. The find skill reads it with `get_settings`.

| Key | Default | Values |
| --- | --- | --- |
| `job_sites` | `["boards.greenhouse.io", "jobs.lever.co", "jobs.ashbyhq.com"]` | The job board hosts the find skill searches beside freehire, in the browser or as a `site:<host>` web search when a board has no search page of its own: by default the Greenhouse, Lever and Ashby boards, plus any host the user adds. The **Jobs** tab has a checkbox for each and an **Add A Job Board** input that takes a host or a URL; clearing a box removes the host from the list, and a host the user added can also be removed |

Each entry is normalized to a bare lowercase host: no scheme, no `www.`, no port and no path, so `https://www.Wellfound.com/jobs` is stored as `wellfound.com`; a repeated host is kept once. The dashboard and a hand-edited file follow the same rule (`normalizeJobSiteHost` in `src/engine/settings/modes.ts`). A user's own saved search page, a URL with filters, belongs in the profile's `job_sites` instead.

A home whose file has no `job_sites`, because it was made before this key or never saved it, reads the three defaults. A list the user saved is kept as it is otherwise, an empty one included. A list that is not all valid hosts reads as the defaults, with a warning, and the next save keeps the stored value unless the user changes it.

- **Example.** The user clears Lever and adds `https://wellfound.com/jobs`. The file then holds `job_sites = ["boards.greenhouse.io", "jobs.ashbyhq.com", "wellfound.com"]`, and a later version that adds a board does not add it to this list. A host saved before shows on the Jobs tab with the host as its label.
- **Edge case.** `job_sites = ["wellfound"]`. No public host, so the list reads as the three defaults with a warning; the dashboard refuses the same entry inline.
- **Edge case.** `job_sites = []`. Find searches freehire and the profile's own job sites only.

## 12. `[agent]`

The dashboard writes it from Settings, **General**, **Agent And Scheduled Runs**, under the **Agent** select. The agent is `[schedule] host`: the one agent for scheduled runs and the dashboard's own chats. A dashboard chat runs on it when it can stream a chat, else on the first registered agent that can. `[agent]` holds, per workflow, the model and reasoning effort for that agent. The only workflow today is `augment`, which covers a role's **Augment** and **Augment Skills**; the workflow names live in `AGENT_WORKFLOWS` (`src/engine/settings/settings.ts`).

| Key | Default | Values |
| --- | --- | --- |
| `[agent.augment] model` | `""` | A model the agent offers (for Claude Code `fable`, `opus`, `sonnet` or `haiku`). Blank: the augment skill's tier |
| `[agent.augment] effort` | `""` | An effort level the agent offers (for Claude Code `low`, `medium`, `high`, `xhigh` or `max`). Blank: the agent's default |

The choices come from the agent's adapter, through `GET /api/agent`; Settings shows only what the selected agent offers and hides both selects for an agent that offers none. Saving a model or effort the agent does not offer is refused. A chat runs with the saved values when it starts and keeps them for its follow-ups, even when Settings change mid-chat.

- **Example.** `[schedule] host = "claude"` with `model = "fable"` and `effort = "high"`: the next augment chat runs `claude` with `--model fable --effort high`.
- **Edge case.** A hand-edited `effort = "turbo"`, or a model the agent does not offer, reads as blank, with a warning, and never fails the file.
