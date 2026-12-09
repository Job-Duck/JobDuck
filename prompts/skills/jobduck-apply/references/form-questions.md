# Answering form questions

Read this in step 5 before filling the first form of a run, and whenever a question's source is unclear. Every answer comes from the profile (`get_profile`) or the `[apply]` manifest (`get_permissions`); skill and experience screeners are derived from the profile (below); anything else neither covers is asked once and saved, never guessed, because a guessed answer goes to an employer in the user's name.

## Profile fields

- Contact, links, location, experience, education: from `get_profile`; zip or postal code → `postal_code`; preferred name → `preferred_name`; pronouns → `pronouns`; languages → `languages`.
- Recurring questions: from `[apply.answers]`.

## Middle name and GPA

- Middle name → `middle_name`, never a stop. Blank means the user has none: leave the form field empty when it allows that, else write "N/A".
- GPA → the `gpa` of the `education` entry the question is about (the degree or school it names, else the most recent entry), as written (e.g. "3.8/4.0"). When that entry has no `gpa`: leave an optional field blank; a form that requires a GPA is a stop to ask the user (Stops), then save the answer to that entry's `gpa` with `update_profile` (the `education` list is replaced whole: send every entry).

## Eligibility

- Eligibility questions from their profile fields: citizenship → `citizenship` (Citizenship below); work authorization → `work_authorization`; sponsorship now → `sponsorship_required`; sponsorship later → `sponsorship_required_future`; US person or export control → Citizenship below; start date → `start_date`; notice period → `notice_period`; non-compete or non-solicitation agreement → `non_compete`. An unanswered field is a question nothing covers (below): never answer it as "no".
- Relocation ("Are you open to relocating for this role?") from the profile's `relocation` with `relocation_locations`: the posting is remote, or inside the home metro of `location` → not applicable (pick the form's "not applicable" or "no relocation needed" option, else no); otherwise `relocation` `yes` → yes when `relocation_locations` is empty (anywhere) or names the posting's place, else no; `no` → no; `ask` → a stop to ask the user for this form, saving nothing. A blank `relocation` is asked before the run (below).
- Willing to work in an office: yes when `work_modes` includes `hybrid` or `onsite`, else no.

## Asked before the run

`citizenship`, `work_authorization`, `us_person` and `relocation` are required answers: SKILL.md step 0 asks them, with every other blank required apply field, in one message before the first form. A form that still meets one blank (the user skipped it) is a question nothing covers (below): ask once and save it with `update_profile`.

## Citizenship

`citizenship` lists ISO 3166 alpha-2 codes, one per country the user is a citizen of (`["US", "CA"]` for a dual citizen). These questions are answered from it in every mode, never as a stop:

- "What is your citizenship?", "Nationality", "Country of citizenship": the country of the first code, in the form's wording (a dropdown's matching country); a form that takes several gets every code.
- "Are you a citizen of <country>?": yes when that country's code is in `citizenship`, else no.
- "Are you a US person?" (export control, ITAR, EAR): yes when `citizenship` includes `US`; otherwise from `us_person`, since a permanent resident, refugee or asylee is a US person too.

A blank `citizenship` is asked before the run (below), like any blank required answer; never infer it from `location`, `work_authorization` or a past employer.

## How did you hear about us

- "How did you hear about us?" (or how the user found this job) is derived, never a stop, in every mode:
  1. `[apply.answers] heard_about_us` when it is set.
  2. Otherwise, where the posting was found: the job board's name when it came from a board, "Company website" when it came from the employer's own careers page, or "Job board" when it came from freehire search results (`search_jobs`).
  3. On a dropdown, pick the closest option, else "Other" or "Online job board".
  Never save a derived answer to `[apply.answers]`: it differs per posting.

## Interview accommodations and knowing an employee

These are answered from `[apply]` in every mode, never as a stop; neither belongs to a mode, and each defaults to "No".

- "Do you need accommodations for interviews?" (or any accommodation during the hiring process) → `interview_accommodations`.
- "Do you know or are you related to anyone who works here?" (a friend, a relative or a referral contact at the company) → `knows_employee`.
- Type the stored text as written; on a yes/no control, pick yes when the text starts with "Yes", else no, and put the rest of the text in a follow-up field when the form offers one.

## Can you work in a country

- "Can you work in <country>?" (or "Are you legally authorized to work in <country>?") is answered from `work_authorization`, which names the right to work country by country (e.g. `US: H-1B, needs sponsorship; Canada: citizen`); for the United States, from `us_work_authorized` too.
- When `work_authorization` does not name that country, stop and ask the user per Stops, then add the answer to `work_authorization` with `update_profile`; never guess from another country's status.

## Self-identification

- Self-identification questions (voluntary: gender, race or ethnicity, veteran status, disability status) never stop the form. `eeo = "decline"` → the form's decline / prefer-not-to-say option on every one. `from_profile` → fill each from `apply.self_id.*`:
  - gender → `apply.self_id.gender`, race or ethnicity → `apply.self_id.race`, veteran status → `apply.self_id.veteran_status`, disability status → `apply.self_id.disability_status`. Each holds a stable id (`two_or_more_races`, `not_veteran`, `yes`); pick the form's option that means the same, whatever its wording (`veteran` → "I identify as one or more of the classifications of a protected veteran", `no` → "No, I don't have a disability");
  - a stored `decline`, a missing answer, or a form with no option that clearly means the stored answer → the form's decline option; never guess a nearer one and never stop to ask;
  - pronouns → `pronouns`, else the decline option or blank;
  - any other demographic question (sexual orientation): its `[apply.answers]` entry when there is one, else the decline option. Never ask the user mid-form and never save a new demographic answer.
  Show these answers at the gate only as "self-identification: from your settings", and never write them into a note, an event or the report.

## Salary and free text

- Salary per `salary_mode`: `match_scaled` (the default) → the match-scaled number below; `fixed` → `salary_fixed_total` or `salary_fixed_base` as the field asks; `leave_blank` → blank when optional, ask when required.
- **`match_scaled`.** Work out the number from the posting's pay (`get_application` or `find_application`: `pay_min`, `pay_max`, `currency`, `pay_period`) and the application's `match_score`:
  1. **Match score.** Use the application's stored `match_score`. When it is null, score the posting 0-100 with the find skill's fit rubric (step 4 of `jobduck-find`), then store it with `update_application` (`id`, `match_score`).
  2. **Posted range** `low` to `high`: `low + (high − low) × match_score / 100`, rounded to the nearest 1,000. A 90% match on 200k–250k gives 200k + 50k × 0.9 = 245k.
  3. **A single posted number** (only `low`, only `high`, or both equal): use that number.
  4. **No posted number:** use the profile's `pay_floor`. When `pay_floor` is blank too: blank when the field is optional, ask when it is required.
  5. **Floor.** The answer is never below the profile's `pay_floor`: raise it to `pay_floor` when it comes out lower.
  6. **Currency and period.** Answer in the posting's currency and pay period. When the form asks for another period, convert with 2,080 hours a year (52 weeks of 40 hours): hourly × 2,080 = yearly, monthly × 12 = yearly. Compare with `pay_floor` (a yearly amount) in the same period.
- **Record the number asked.** In every `salary_mode`, whenever a salary number was entered on the form, store it after filling with `update_application` (`id`, `salary_asked`: the whole amount entered, `salary_asked_currency`: its 3-letter code, e.g. `USD`). A field left blank stores nothing.
- Free text per `free_text`: `never` → stop and ask; `draft_for_approval` → draft from the profile's `summary`, `experience` and `projects` and show it at the gate; `auto_from_profile` → write it, grounded only in the profile, within the character limit.

## Agreements, consents and attestations

`agreements` is the one setting for the privacy policy, data processing and terms boxes; `[apply.consents]` holds the four other consents.

- Standard application agreements (the privacy policy, data processing consent, the terms of the application) per `agreements`: `accept` → tick them; `ask` → a stop to ask the user (Stops).
- Arbitration, background check, electronic signature and marketing opt-in: tick a box only when its `[apply.consents]` key (`arbitration`, `background_check`, `e_signature`, `marketing_opt_in`) is true; otherwise ask.
- Unknown kinds of agreement: ask.
- An attestation about how the application was made (that no AI or automated tool was used, that the user filled it in personally): always a stop to ask the user (Stops), in every mode; never tick or answer it.

## Skill and experience screeners

These never stop the form, in any mode. They are derived from the profile's `experience` every time and never saved to `[apply.answers]`.

- **Years with a skill, tool or area** ("How many years of work experience do you have with IT Integration?"):
  1. Count the roles in `experience` whose title, description, facts or `skills` show that skill or clearly matching work. For example, IT Integration matches API, systems or data integration work.
  2. Add up their dates, counting overlapping time once, and round down to whole years.
  3. When nothing in the profile relates, answer `0`. Never invent a number.
- **"Do you have experience with X?"**: yes when that same evidence exists, else no.
- **Proficiency scales**: set from those years. Under 1 is beginner, 1–3 intermediate, 3–6 advanced, over 6 expert.
- **At the approval gate**, show each one as `derived from <role titles>`, or `0: nothing related in the profile`, so the user can correct it.

## A question nothing above covers

- Ask the user once, then save the answer to `[apply.answers]` under a short snake_case key with your file tools so the next run never asks again. Never guess. In a scheduled run, record it as `pending` per Stops instead and save no new entry.
