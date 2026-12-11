# Module settings

Read this for Step 3 of the setup skill, or for `setup --module <name>`. Each section lists one module's settings with its defaults in brackets. A default only describes a setting never saved: when `permissions.toml` or the profile already holds a value, keep it and do not ask it again unless the user wants to change it. The dashboard Settings tab (`jobduck dashboard --view settings`) shows all of them with explanations, so point the user there first.

When the user cannot use a browser, ask each chosen module's questions in a single message with the defaults shown, confirm the answers back, then write them: profile keys with `update_profile`, and `[apply]`, `[cv]`, `[track]` and `[network]` in `permissions.toml` with your file tools, keeping it valid TOML. Run the sections in order cv, find, track, apply, interview, network, and only for the modules the user chose: a question for a module they did not pick is noise they have to wade through.

## Module: cv

The `[cv]` keys live in `permissions.toml`; the user sets them in the dashboard (the CVs page Settings button, or Settings, CVs), so point them there first:

- `page_limit` [2]: the most pages a CV may have, 1 to 3.
- `section_order_mode` [`agent`]: `agent` (the cv skill picks the section order per posting and names its reason in the CV's label) or `rules` (the first `order_rules` entry that matches, else `section_order`).
- `section_order` [`["summary", "experience", "education", "skills", "projects"]`]: the default order of those five sections.
- `order_rules` [none]: `[[cv.order_rules]]` entries, each with `title_keywords` (matched against the posting title, ignoring case) and an `order` of the same five sections; the first match wins.
- `augment_experience` [true]: the augment skill's experience part (accepted facts per role). While on or unset, the agent offers once to augment the roles `get_onboarding_status` lists in `roles_without_facts`.
- `augment_skills` [true]: the augment skill's skills part (skills researched from the target role's postings, confirmed by the user).

Both `augment_*` keys apply only while the cv module is on.

1. **Page limit** `[cv] page_limit` [2].
2. **Facts never to change**: titles, dates, metrics, names to copy verbatim → field `fixed_facts`, one per entry.
3. **Writing style**: tone, length, words to avoid, a sample paragraph they like → field `writing_style`.
4. **CV files** `cv_files`: existing PDFs to upload as-is and which job titles each fits, as `match` (case-insensitive regex on the job title) and absolute `path`. The first match wins; offer a catch-all `match = ".*"` last. Suggest keeping them in the workspace `cv/` folder.

## Module: find

The required find answers come from `missing_fields` (Missing fields in the setup skill), so no separate list is kept here. The optional ones, with their schema defaults, are on the dashboard Profile tab; ask only those the user brings up:

- `target_titles`, and `seniority` inferred from `years_experience` (state it, ask to confirm);
- `match_strictness` [`balanced`]: `strict` only roles the user fully meets, `balanced` a few years or must-haves short is fine, `stretch` reach roles too (thresholds in the find skill's strictness table);
- `job_sites`, one entry per site searched on every run: an absolute http(s) `url` plus an optional `note` (e.g. "filter to remote").

In `permissions.toml`, `[find]` holds one key, set on the dashboard Settings, Jobs tab:

- `[find] job_sites` [`["boards.greenhouse.io", "jobs.lever.co", "jobs.ashbyhq.com"]`]: the ATS job board hosts the find skill searches in the browser beside freehire on every run, one checkbox each on the dashboard; clearing one removes it, and an empty list searches none. It is a list of hosts, separate from the profile's `job_sites` above (sites with a `url` and a `note`). A list the user saved is never overwritten by new defaults.

## Module: track

1. Explain: applications live in a local SQLite database at `<home>/jobduck.db` in the Job Duck home; nothing leaves the machine. `jobduck dashboard` shows them, with notes and status changes.
2. Run `jobduck doctor --workspace <workspace>` and confirm the database check passes.
3. Mail is optional. Job Duck fetches no mail itself: only the opt-in sort-mail, interview-mail and follow-up skills read it, through the host's mail tool, when the user asks. Never ask for a mail password or token; the user reports outcomes by word with the track skill.

## Module: apply

The `[apply]` manifest in `permissions.toml`.

1. **Autonomy** `autonomy` [`auto`]: `auto` (submit with no approval; CAPTCHAs, SMS codes, sign-ins, false consents, attestations and unanswered eligibility fields still stop), `confirm_each` (approve each submit; the agent moves on to the next form by itself), `confirm_batch` (approve a filled batch by name), `auto_after_approvals` (confirm each until `approvals_before_auto` [10] approvals with no corrections, then submit without asking).
2. **Consents** `[apply.consents]` [true each]: `arbitration`, `background_check`, `e_signature`, `marketing_opt_in`. False means "ask me each time", not "refuse". **Standard agreements** `agreements` [`accept`], the one setting for the privacy policy, data processing and terms boxes: `accept` (the agent accepts them) or `ask`; the wizard's Common Questions step sets it.
3. **Demographic questions** `eeo` [`from_profile`] and `self_id` (`[apply.self_id]`, [`decline`] each): almost every application asks these. Say first that answering is voluntary, that the answers stay in `permissions.toml` on this machine, and that "prefer not to disclose" is always fine. Then ask the four in one message, each with its choices:
   - `gender`: `male`, `female`, or `decline`;
   - `race`: `american_indian_or_alaskan_native`, `asian`, `black_or_african_american`, `hispanic_or_latino`, `native_hawaiian_or_other_pacific_islander`, `white`, `two_or_more_races`, or `decline`;
   - `veteran_status`: `veteran`, `not_veteran`, or `decline`;
   - `disability_status`: `yes`, `no`, or `decline`.
   Save each answer under `[apply.self_id]`; a skipped or declined one is `decline`. Leave `eeo` at its default `from_profile`: every `[apply.self_id]` answer defaults to `decline`, and a `decline` answer is filled with the form's decline option, so a user who answers none still declines every question. Set `eeo = "decline"` only when the user asks to decline them all whatever `[apply.self_id]` holds. These answers are sensitive, so never repeat them back in a summary, a note or a report.
4. **ATS accounts** `ats_accounts` [`reuse`]: `never`, `reuse` (the user types passwords), `create`.
5. **Emailed verification codes** `email_codes` [`auto_from_mail`]: `ask` (stop and ask the user), `auto_from_mail` (the apply skill reads a code the open form just emailed with the host's own mail tool, when the host has one; it never asks for mail access or a password).
6. **Salary fields** `salary_mode` [`match_scaled`]: `match_scaled` (the posted range scaled by the application's match score, `low + (high − low) × match_score / 100`, a single posted number as is, the profile's `pay_floor` when none is posted, never below `pay_floor`; no amounts to set), `fixed` (`salary_fixed_total` / `salary_fixed_base`), `leave_blank` (skip when optional, ask when required).
7. **Uploads** `uploads` [`["cv", "cover_letter"]`]: any of `cv`, `cover_letter`, `portfolio`, `transcript`; paths other than CVs go in `[apply.answers]` (`portfolio_path`, `transcript_path`).
8. **Cover letter** `cover_letter` [`only_when_required`]: `only_when_required`, `never`, `always`.
9. **CV tailoring** `tailor_cv` [`when_bottleneck`]: `never`, `when_bottleneck` (only when the stock CV hides a must-have the user really has), `always`. **Tailored CV approval** `approve_tailored_cv` [true]: a CV the agent tailored is submitted only after the user approves it on the dashboard CVs page; `false` submits it without approval.
10. **Free-text questions** `free_text` [`auto_from_profile`]: `never`, `draft_for_approval`, `auto_from_profile`.
11. **Companies to skip** `skip_companies`; **applications per run** `max_per_run` [50]; **reapply after** `reapply_after_days` [90]: days after a role closed as rejected, withdrawn or unanswered before it can be applied to again. **Skill years** `skill_years` [`since_first_use`]: how an "N+ years of <skill>" question is answered, from each skill's first-use date (`since_first_use`) or the profile's `years_experience` (`overall`, for a CV that leaves out older roles); do not ask it, set it only when the user brings it up.
12. **Marker** `marker` [true]: paste the `JobDuck-Application-Id` line into an optional free-text field so a later email can be matched.
13. **Standard answers** `interview_accommodations` ["No"] and `knows_employee` ["No"]: short free text typed into "Do you need accommodations for interviews?" and "Do you know or are you related to anyone who works here?". Do not ask either; set one only when the user brings it up (for example "Yes, a quiet room").
14. **Recurring answers** `[apply.answers]`, string values: at least `sponsorship_detail`, `government_official`; `heard_about_us` is optional: when it is blank, the apply skill answers with where the posting was found. Non-compete, notice period, experience, education, start date, languages, authorization and sponsorship are profile fields; do not ask them again. Relocation is never asked here: openness to relocating is the profile field `relocation`, with `relocation_locations`, asked with the missing fields, and the apply skill answers a form's relocation question from them.

State plainly, without asking: CAPTCHAs and SMS verification codes always stop for the user. That is not configurable. Emailed codes stop too unless `email_codes = "auto_from_mail"`.

## Module: interview

1. Explain what the interview skill does: prep packs from the posting and the profile, a mock interview on request, and outcomes recorded with `update_status` (needs `track`).
2. Ask for two or three stories per area the user expects (leading without authority, a failure, a conflict, a hard technical problem): situation, task, action, result, a number if there is one. Add each as a bullet, marked as a story, to its role's `bullets` in the `experience` field with `update_profile` (the list is replaced whole: send every role).
3. Ask which interview formats they find hardest; add them to `writing_style` as coaching notes.

## Module: network

The network skill finds the people behind an application (recruiters, hiring managers, founders), drafts one personal intro per person and sends each from the user's own LinkedIn, X or mail account only after the user's OK on that exact message, then logs the replies. Setup turns the module on and sets its two limits in the `[network]` table of `permissions.toml`:

1. **Module** `[modules] network = true`.
2. **Daily send cap** `daily_send_cap` [10], a whole number from 1 to 50: the most connection requests and first messages sent on one local calendar day. A send past it is refused until the next day; suggest a low number, since a burst of messages can get an account restricted.
3. **No reply after** `no_reply_days` [14], a whole number from 1 to 90: days after the last message sent with no reply before the network skill offers to mark the contact no reply.

Do not give LinkedIn's terms notice here: the network skill gives it once, the first time it runs, through `get_network_status` and `mark_network_notice_shown`.
