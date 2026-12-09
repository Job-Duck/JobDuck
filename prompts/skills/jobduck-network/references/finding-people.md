# Finding people

Read this for step 3 of the network skill.

## Where to look

Only with the host's browser tool, in the user's own signed-in session. Never a headless scraper, a separate or new account, a people-search service, or any session but the user's own. If the user is not signed in to a site, say so and skip that site; never sign in for them.

1. **The posting** (`get_application`, or `find_application` with `with_text: true`): a recruiter or hiring manager named on it, and the team the role sits in.
2. **LinkedIn**, in the user's session: the company's page, its People tab filtered by the team or title, and the profiles the search returns. Read each profile's name, current title, company and what they post or list about their work.
3. **X**, in the user's session: the founders' and the hiring team's own accounts, when they link them or the company does.
4. **The company's own site** (team, about, careers, contact pages): names and titles, and an email address only when that page publishes it.

Read pages only. Never connect, follow, like, endorse or message while finding people.

## Whom to find

| `role` | Who | When |
| --- | --- | --- |
| `recruiter` | The recruiter or talent partner for the role or the team | Always |
| `hiring_manager` | The person the role reports to | Always |
| `founder` | A founder or co-founder | A small company, or the user asks |
| `employee` | A peer on the team | Only when the user asks |
| `other` | Anyone else the user names | Only when the user asks |

Stop at the few people who matter most: usually three to five. A long list invites messages to people with no reason to answer.

## Ranking

Rank by how directly the person decides on or routes this application: the named recruiter or hiring manager first, then the likely manager by team and title, then founders, then anyone else. Prefer a current role at the company over a past one; skip anyone who left.

## Recording

For each person, `record_contact` with:

- `name`, `company`, `role` and `title` as their profile shows them;
- `application_id` when the search was for an application;
- `profile_url` for LinkedIn or X, `email` only when published;
- `channel`: `linkedin` by default, `x` when that is where they are reachable, `email` only with a published address;
- `relevance`: one sentence on why this person matters, such as "Recruiter named on the Acme posting".

When `record_contact` returns `created: false`, the person is already recorded: keep that contact, do not record them again.

## Showing the list

One line per person, ranked: name, title, role, channel, relevance. Ask the user whom to contact; draft only for the people they pick.
