# Recording a new posting

Read this in step 3 when dedupe found nothing and the posting is about to be started with `record_application`. The interview and interview-mail skills point here when they record an application, and Stops uses these fields for a `pending` one.

## The call

`record_application` with `status: "saved"` and:

- `url` (the posting URL you apply on), `title`, `company`, `location`, `source: "agent"`;
- `extracted`: from the posting text (`find_application` with `url` and `with_text: true`, then `posting.text`); fill only what the text states, `raw`/enrichment data may seed `job_type` and `experience_level` only. Every key below, `null` where the posting is silent, quotes copied exactly: `title_clean`, `company`, `canonical_role`, `team_org`, `experience_level`, `min_experience_years`, `education_requirement`, `job_type`, `work_mode`, `locations` (objects with `raw`, `country`, `state`, `city`, `work_mode`), `pay_period`, `pay_min`, `pay_max`, `currency`, `pay_quote`, `bonus_eligible`, `bonus_pct_min`, `bonus_pct_max`, `bonus_amount_min`, `bonus_amount_max`, `equity_eligible`, `equity_amount_min`, `equity_amount_max`, `equity_period`, `equity_vesting_years`, `equity_pct_min`, `equity_pct_max`, `stated_total_comp_min`, `stated_total_comp_max`, `comp_quote`.

Keep the returned `id` and `marker`; `duplicate: true` means dedupe failed: report it.

## Act on `resolution.next`

Job Duck has filled what freehire and the posting page state; `resolution.next` says what is left for you:

- `agent_browser` (Job Duck could not read the page): open the posting with the host's browser and call `resolve_posting` with the `id` as `application_id` and the page `text`;
- `agent_fill`: call `resolve_posting` with `fields` for the core fields in `resolution.missing` that the posting text states (`pay` means `pay_min`, `pay_max`, `pay_period`, `currency`), each `{ field, value, quote }` with the quote copied verbatim;
- `done`: continue. With `quality: "gone"` (the page answered 404 or 410) tell the user the posting looks closed before going on.

A field the posting does not state stays empty. A rejected proposal is reported, never retried with an invented quote.
