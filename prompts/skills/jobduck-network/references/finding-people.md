# Finding people

Read this for step 3 of the network skill.

## Where to look

Only with the host's browser tool, in the user's own signed-in session. Never a headless scraper, a separate or new account, a people-search service, or any session but the user's own. If the user is not signed in to a site, say so and skip that site; never sign in for them.

1. **The posting** (`get_application`, or `find_application` with `with_text: true`): a recruiter or hiring manager named on it, and the team the role sits in.
2. **LinkedIn**, in the user's session: the company's page, its People tab filtered by the team or title, and the profiles the search returns. Read each profile's name, current title, company and what they post or list about their work, and the warmth signals below.
3. **X**, in the user's session: the founders' and the hiring team's own accounts, when they link them or the company does.
4. **The company's own site** (team, about, careers, contact pages): names and titles, and an email address only when that page publishes it.

Read pages only. Never connect, follow, like, endorse or message while finding people.

## Whom to find

| `role` | Who | When |
| --- | --- | --- |
| `recruiter` | The recruiter or talent partner for the role or the team | Always |
| `hiring_manager` | The person the role reports to | Always |
| `founder` | A founder or co-founder | A small company, or the user asks |
| `referrer` | A peer or alum at the company who can refer the user | When the page shows them with a tie to the user |
| `employee` | A peer on the team | Only when the user asks |
| `other` | Anyone else the user names | Only when the user asks |

Stop at the few people who matter most: usually three to five. A long list invites messages to people with no reason to answer.

When the user asks for the people on a team ("the engineers on the team"), record everyone the site's people search or the company page shows on that team, cold ones included. Ranking puts the cold ones last; it never drops them.

## Warmth signals

For each person, read what the user's signed-in session shows, and nothing more. Call `get_profile` once first for the user's education and experience.

| Signal | Where it shows | Record |
| --- | --- | --- |
| Degree | The 1st / 2nd / 3rd badge by the name | `degree` 1, 2 or 3 |
| They know each other | A 1st-degree person whose message history with the user shows a real conversation | tie `known`, evidence such as "messaged in 2024 about a meetup"; a bare connection with no history is no `known` tie |
| A mutual connection | A 2nd-degree person's mutual connections line | tie `mutual`, `via` the mutual's name as shown, evidence such as "2 mutual connections including <name>" |
| Same school | Their education lists a school in the user's profile education | tie `alumni_school`, `via` the school |
| Same past employer | Their experience lists a company in the user's profile experience | tie `alumni_employer`, `via` the company |
| A recent post | A post of theirs from the last few months about the role, the team or the company | tie `recent_post`, evidence naming the post's topic |
| Department and team | Their title, headline or experience entry | `department` and `team` |

Record each tie with the evidence the page shows, quoted or summarised. Never record or claim a tie the page does not show: no guessed mutual, no school inferred from a city, no `known` from a connection badge alone. When the page shows a mutual count but no name, the tie is `mutual` with that count as its evidence and no `via`.

## Ranking

Record everyone, then call `list_contacts` with the `application_id` (or `company`) and `order: "warmth"`. It ranks by warmth (known, then mutual, then alumni, then recent post, then cold) and, within the same warmth, by decision power (hiring manager, founder, recruiter, referrer, employee, other). Prefer a current role at the company over a past one; skip anyone who left.

## Recording

For each person, `record_contact` with:

- `name`, `company`, `role` and `title` as their profile shows them;
- `application_id` when the search was for an application;
- `profile_url` for LinkedIn or X, only as an address you opened in the host's browser tool (copied from the address bar or a link you followed), never built from a name or a URL pattern; leave it out when you have not opened the profile. `email` only when published;
- `channel`: `linkedin` by default, `x` when that is where they are reachable, `email` only with a published address;
- `relevance`: one sentence on why this person matters, such as "Recruiter named on the Acme posting";
- `degree`, `department`, `team` and `ties` as the warmth signals above found them.

### Recording the mutual

When step 4's mutual check finds a known mutual, or the user asks a mutual for an intro, record the mutual as their own contact: open the mutual's own profile in the user's session, set `profile_url` to the address you opened (never one built from their name), and read their degree and ties from that page as above. For a 1st-degree mutual with a message history of a real conversation, that is a `known` tie with the history as evidence. Being someone's mutual is the reason they matter, so it goes in `relevance` ("Mutual connection who can introduce the user to <name>"), never as a `mutual` tie on them: a `mutual` tie belongs only on the 2nd-degree person whose page names them.

When `record_contact` returns `created: false`, the person is already recorded: keep that contact, do not record them again. When you read new ties for them, `update_contact` with the full `ties` list (it replaces the old one).

## Showing the list

One line per person, in the `order: "warmth"` order: name, title, role, warmth and the tie behind it (such as "mutual: <name>" or "alumni: Example University"), channel, relevance. Ask the user whom to contact; draft only for the people they pick.
