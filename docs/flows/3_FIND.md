# 3. Find

From "find jobs" to a shortlist saved in the store. Find reads and records; it never applies and never changes the profile.

```mermaid
flowchart LR
    A["Read the profile and its unset fields"] --> B["Search each job site in the browser"]
    B --> C["Drop what is plainly off, unopened"]
    C --> D["Open the rest, read the posting"]
    D --> E["Hard filters, then a score"]
    E --> F["Save each fit, with its URL"]
    F --> G["Show the shortlist"]
```

## 1. Start from the profile

**A find run reads the profile once: the target titles, the locations, the pay floor, the eligibility fields and the job sites to browse.**

- **Example.** The profile lists two job sites. The run searches both, and any extra source that is switched on.
- **Edge case.** A required field is unset. The run says which, carries on with what it has, and flags every posting that depends on it.

**It also reads the recent applications the cv skill marked a poor fit (`poor_fit_reason`). For each, it names to the user the target title or filter that let the posting through, and suggests the change; only the user makes it.**

- **Example.** A Clinical Research Scientist posting was a poor fit: "Asks for trial design and SAS; 1 of 20 accepted facts fit." The run says it came in through the target title "Research Scientist" and suggests narrowing that title.
- **Edge case.** The user keeps the title. The run never changes the setting; it only down-ranks postings like that one.

## 2. Search like a person

**The agent searches each site in the browser with the profile's titles, and reads the result lists.**

- **Example.** Three queries per site, one per target title, newest first.
- **Edge case.** A site shows a sign-in page. The run skips that site, says so, and finishes the others. Signing in is the user's.

## 3. Filter hard before reading

**A posting that plainly fails a filter is dropped from the result list without being opened.**

| Hard filter | Dropped when |
| --- | --- |
| Title | It is outside the target titles and seniority |
| Location and mode | It is outside the profile's locations and modes, and relocation is no |
| Pay | Its stated top is under the floor |
| Eligibility | It states a requirement the profile does not meet |
| Already known | The store has an application for it |

- **Example.** A listing reads "Intern, unpaid". It is never opened.
- **Edge case.** The listing does not show the fact a filter needs. The posting is opened, and the filter runs on the full text.

## 4. Score what is left

**Each posting that passes gets a score from 0 to 100 and one line of why, against the profile's history and skills.**

- **Example.** "86: agent tooling and evaluation, both in the last two roles; onsite in a listed city."
- **Edge case.** A posting passes the filters with a flag, such as "needs a move". It is scored, and the flag stays on its row.
- **Edge case.** A posting looks like a recent poor fit: the same company and role, or the same must-haves it lacked. Its score drops, and its Gaps say why.

## 5. Save every fit as it is found

**Each shortlisted posting is recorded at once: the posting with its URL, and an application with status saved, its score, its flags and the CV to use.**

- **Example.** The run is stopped after ten postings. The ten are in the store, and the next run skips them.
- **Edge case.** The posting leads to the employer's own site to apply. Both URLs are recorded on the one posting.

## 6. End with one table

**The run shows the shortlist, best first: company, role, location, pay, score, flags, the CV to use and how to apply.**

- **Example.** The user answers with row numbers, and [apply](4_APPLY.md) starts from those saved applications.
- **Edge case.** Nothing fits. The run says how many were seen and which filter removed the most, so the user can loosen one.

## 7. Find stays cheap

**A run has a turn limit and a cap on postings opened, both settings.**

- **Example.** At the cap, the run stops, reports, and says how many listings it did not reach.
- **Edge case.** The user asks for "everything from this week". The cap still holds; the run says so and offers to continue.
