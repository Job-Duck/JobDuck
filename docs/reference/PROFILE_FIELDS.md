# Profile fields

Every field of the profile, by group. The profile lives in the store; see [DATA.md](../architecture/DATA.md). Setup, the dashboard and the tools all read this one schema.

**Required** means a skill stops and asks when the field is unset. A required field has no default: unset is never read as no.

## 1. Identity

| Field | Type | Required | Used by |
| --- | --- | --- | --- |
| `name` | Text | For apply | cv, apply |
| `middle_name` | Text; blank means none, so the apply skill leaves a middle-name field empty, or writes "N/A" when the form requires it | No | apply |
| `preferred_name` | Text; asked in the setup wizard's Common Questions step | No | apply |
| `pronouns` | Text; asked in the Common Questions step | No | apply |
| `email` | Email | For apply | cv, apply |
| `phone` | Phone | No | cv, apply |
| `location` | Text: city, region, country | For apply | cv, find, apply |
| `postal_code` | Text: ZIP or postal code; asked in the Common Questions step when blank | No | apply |
| `links.linkedin` | URL | No | cv, apply |
| `links.github` | URL | No | cv, apply |
| `links.portfolio` | URL | No | cv, apply |

## 2. Eligibility

| Field | Type | Required | Used by |
| --- | --- | --- | --- |
| `citizenship` | List of ISO codes, the same as `countries`; a dual citizen lists both. Asked in the Common Questions step | Yes | find, apply |
| `work_authorization` | Text: the right to work in each searched country, e.g. `US: H-1B, needs sponsorship; Canada: citizen` | Yes | find, apply |
| `sponsorship_required` | Yes or no | Yes | find, apply |
| `sponsorship_required_future` | Yes or no | Yes | find, apply |
| `visa_type` | `none_needed`, `h1b`, `h1b_transfer`, `f1_opt`, `f1_stem_opt`, `o1`, `tn`, `l1`, `green_card_pending`, `other`; shown as None Needed, H-1B, H-1B Transfer, F-1 OPT, F-1 STEM OPT, O-1, TN, L-1, Green Card Pending, Other. Asked in the Common Questions step | When `sponsorship_required` is yes | find, apply |
| `visa_note` | Text: what a form may ask about the visa that the type does not say, such as an end date. Asked in the Common Questions step | No | apply |
| `us_person` | Yes or no: export-control (ITAR) status. Asked only when `countries` includes `US` | When `countries` includes `US` | find, apply |
| `relocation` | `yes`, `no`, `ask` | Yes | find, apply |
| `relocation_locations` | List: where the user would relocate; empty means anywhere. Asked when `relocation` is `yes` | When `relocation` is `yes` | find, apply |
| `start_date` | `immediately`, `2_weeks`, `1_month`, `2_plus_months`; asked in the Common Questions step | For apply | apply |
| `notice_period` | Text | No | apply |
| `non_compete` | Yes or no: bound by a non-compete or non-solicitation agreement; asked in the Common Questions step | For apply | apply |
| `government_official` | Yes or no: the user or a close relative is or was a government official (public official, employee of a government body or state-owned company, or political party official); asked in the Common Questions step | For apply | apply |
| `languages` | List; prefilled from the imported resume and confirmed in the Common Questions step | No | cv, apply |
| `education_level` | Text | No | cv, find, apply |
| `years_experience` | Number: set from the imported work history | No | find, apply |

- **Example.** `start_date = 2_weeks`: a form that asks "When can you start?" gets two weeks.
- **Relocation is a stored answer.** A form that asks about relocating gets not applicable when the posting is remote or in the home metro of `location`. Otherwise `relocation = yes` answers yes for the places in `relocation_locations`, or anywhere when the list is empty, and no elsewhere; `no` answers no; `ask` stops to ask the user each time.
- **Sponsorship without a US target.** The Common Questions step asks `sponsorship_required` and `sponsorship_required_future` when the US Application Form step is skipped, so they are never left for the Profile page.
- **Asked in the setup wizard.** The Common Questions step asks `citizenship`, `work_authorization` and `relocation`, `us_person` when the Targets step's countries include `US`, and `relocation_locations` when `relocation` is `yes`, so the Done screen no longer lists them as Still Needed. Any still blank after a resume import is in `missing_fields`, and the setup and apply skills ask them in one message.
- **Visa type is required only with sponsorship.** `visa_type` has `required` and a `requiredWhen` condition on `sponsorship_required` in `src/engine/profile/profile-fields.ts`, the same mechanism as `currency` on `pay_floor`: it is in `missing_fields` only while `sponsorship_required` is yes and the find or apply module is on. Unlike `currency`, it stays shown in the wizard and on the Profile page whatever the answer, so a student on OPT who needs sponsorship only later can still record it.
- **US Person follows the search region.** `us_person` has `required` and the `requiredWhen` condition `{ key: 'countries', includes: 'US' }`, so it is in `missing_fields`, shown in the Common Questions step and shown on the Profile page only while the target countries include the US. The wizard reads the countries the Targets step just chose, before they are saved. While it is hidden, a stored value is neither sent nor cleared. A `requiredWhen` condition takes one of four forms: `equals` a value, `includesAny` of a list, `includes` one item of a list field, or `above` a number.
- **Citizenship answers citizenship questions.** A form's citizenship, nationality or "are you a citizen of X?" question is answered from `citizenship`. A "US person" question is yes when `citizenship` includes `US`, and otherwise reads `us_person`. The find skill skips a posting that requires a citizenship the list does not hold.
- **Edge case.** A form asks "Can you work in Canada?" and `work_authorization` does not name Canada. The application stops and asks; the agent never guesses.

## 3. Search

| Field | Type | Required | Used by |
| --- | --- | --- | --- |
| `target_titles` | List | For find | cv, find |
| `seniority` | Any of: intern, junior, mid, senior, staff, principal, manager | No | find |
| `match_strictness` | `strict`, `balanced`, `broad`; default `balanced` | No | find |
| `work_modes` | Any of: remote, hybrid, onsite | For find | find |
| `countries` | List of ISO codes, derived from `locations` | For find | find |
| `locations` | List of cities or regions | When a work mode is in person | find |
| `pay_floor` | Number: the lowest yearly base pay; `0` for none | For find | find, apply |
| `currency` | ISO code | When there is a floor | find, apply |
| `pay_expectation` | Number: the figure to give when a form insists | No | apply |
| `company_stages` | List | No | find |
| `deal_breakers` | List | No | find |
| `skip_companies` | List | No | find, apply |
| `job_sites` | Records: `url`, `note` | For find | find |

- **Example.** `job_sites` holds two search pages. Every find run opens both.
- **Edge case.** `pay_floor = 0` is an answer: "no minimum". Unset is different, and find asks.

## 4. Answers

The user's standing answers to questions forms often ask.

| Field | Type | Required | Used by |
| --- | --- | --- | --- |
| `answers.heard_about_us` | Text; asked by apply on a form that needs it | No | apply |
| `answers.worked_here_before` | Records: `company`, `detail` | No | apply |
| `answers.referrals` | Records: `company`, `name` | No | apply |
| `answers.custom` | Records: `question`, `answer` | No | apply |
| `self_id.gender` | Text | No | apply |
| `self_id.ethnicity` | Text | No | apply |
| `self_id.veteran` | Text | No | apply |
| `self_id.disability` | Text | No | apply |

- **Example.** The user answers a held question once and says "always answer that". It becomes a row in `answers.custom`.
- **Edge case.** The `self_id` fields are used only when the user set the gate to their own answers; otherwise the agent declines, whatever they hold.

## 5. History

| Field | Type | Required | Used by |
| --- | --- | --- | --- |
| `summary` | Text | No | cv, apply, interview |
| `career_dna` | Text: what the user wants from their next role | No | find |
| `experience` | Records: `company`, `title`, `start`, `end`, `location`, `highlights` | For cv | cv, apply, interview |
| `projects` | Records: `name`, `role`, `url`, `highlights` | No | cv, apply, interview |
| `education` | Records: `degree`, `institution`, `start`, `end`, `gpa` (optional text, e.g. `3.8/4.0`; the apply skill answers a GPA question from the matching entry and stops only when the form requires one and it is blank) | No | cv, apply |
| `skills` | List | No | cv, find, apply |
| `writing_style` | Text: how drafts should sound | No | cv, apply |
| `fixed_facts` | List: statements no draft may change | No | cv, apply |

## 6. Facts

Small, reviewed statements about the user's work. They have their own table and tools, not a field.

| Part | Holds |
| --- | --- |
| Statement | One claim, in a sentence |
| Source | The experience or project it comes from |
| State | Proposed, accepted or archived |

- **Example.** "Cut the nightly build from 40 to 12 minutes" is accepted, and a CV may use it.
- **Edge case.** A proposed fact is never used in a CV until the user accepts it.

## 7. CVs

| Field | Type | Required | Used by |
| --- | --- | --- | --- |
| `cv_files` | Records: `match` (a job title pattern), `path` (a file in `cv/original/`) | For apply | apply |

- **Example.** `match = "forward deployed"` points at one PDF. A posting with that title uploads it.
- **Edge case.** A path no longer exists. `jobduck doctor` names it, and apply holds any posting that needs it.
