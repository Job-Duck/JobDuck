# 8. Network

From an application to the people behind it: found, ranked by how warm they are to the user, introduced one personal message at a time, and their replies logged. The network skill does it, in the user's own signed-in sessions. In the default send mode it sends nothing the user has not approved word for word; in full auto, which only the user turns on, it sends each drafted intro without asking, within the same limits.

```mermaid
flowchart LR
    G{"network module on?"} -- no --> S["Setup offers it"]
    G -- yes --> N{"Terms notice due?"}
    N -- yes --> T["Terms notice for the send mode, once"]
    N -- no --> P
    T --> P["People found with their ties, ranked by warmth"]
    P --> U["User picks whom to contact"]
    U --> D["One intro drafted per person, warmest true tie first"]
    D --> M{"Send mode"}
    M -- approve_each --> O{"User's OK on this exact text?"}
    O -- no --> D
    O -- yes --> C
    M -- full_auto --> C{"Under the daily cap?"}
    C -- no --> W["Stops until tomorrow"]
    C -- yes --> X["Sent, logged as sent"]
    X --> R["Replies read and logged when asked"]
    R --> Q["User answers every reply"]
```

## 1. The module is on and the notice is given once per send mode

**The skill runs only with the network module on. The first run tells the user, once, that LinkedIn's User Agreement forbids automated messaging; the first run after the user turns on full auto also says the agent now sends without asking and can be switched back in Settings.**

- **Example.** The first time the user asks "who should I reach out to at Acme?", the agent records that the notice is given, then opens that turn's answer with the notice word for word as `get_network_status` gives it in `terms_notice_text`: sending through Job Duck can get the LinkedIn account restricted, even one message at a time. It never records the notice in a turn whose answer will not carry it.
- **Edge case.** The module is off. The agent offers the setup skill, which turns it on and sets the daily cap and the No Reply days; the notice still waits for the network skill's first run.
- **Edge case.** The user heard the first notice, then switches Send Mode to full auto. The next run gives the full-auto notice before any send.

## 2. People are found in the user's own session, with their ties

**The recruiter, the hiring manager, the founders and anyone who can refer the user are found with the host's browser tool in the user's signed-in LinkedIn and X, and on the company's own site. For each, the agent reads the degree, the department and team, and the ties the page shows: they know each other, a mutual connection, a shared school or past employer, a recent post. No scraper, no second account, no guessed email address, and no tie the page does not show.**

| Warmth | The page shows |
| --- | --- |
| Known | A 1st-degree connection whose message history shows a real conversation |
| Mutual | A 2nd-degree person and the mutual connection's name |
| Alumni | The same school or past employer as the user's profile |
| Recent post | A recent post about the role or the company |
| Cold | None of these |

The list is ranked warmest first and, within the same warmth, by who decides on the hire.

- **Example.** For an Acme application the agent records the manager of the team (2nd degree, a mutual named on the page), the recruiter named on the posting (same school as the user) and a co-founder (cold), each with one line on why, and the user picks two.
- **Edge case.** The page shows "3 mutual connections" with no names. The tie is recorded with that evidence and no name, and no intro names a mutual.
- **Edge case.** The user asks for the engineers on the team. The agent records everyone the people search or the company page shows on that team, cold ones included; the ranking puts the cold ones last and drops no one.
- **Edge case.** A mutual is named on a page but their own profile was never opened. The agent leaves their profile address out rather than build one from their name: a profile address is only ever one the agent opened.
- **Edge case.** The user is not signed in to X. The agent says so and works from LinkedIn and the company's site only.

## 3. One intro per person, opening with the warmest true tie

**Each intro is written for its reader from their own profile, their recorded ties, the posting and the user's accepted facts, and opens with the warmest tie the page showed. No template, no two alike, nothing invented or overstated.**

- **Example.** The manager spoke about data pipelines; an accepted fact says the user halved a pipeline's run time. The note names both in four sentences.
- **Example.** The manager is 2nd degree through a named mutual. Before any draft to the manager, even one the user asked for, the agent checks the first three named mutuals: a stored known tie, else the mutual's message thread with the user. This mutual is a 1st-degree connection with a real message history, so the user knows them. The agent first asks whether to go through the mutual, and drafts nothing to the manager until the user answers. On a yes it drafts a short note to the mutual instead.
- **Edge case.** A direct draft to the manager was already logged when the user picks the mutual route. The agent logs a note on the manager saying the direct draft is superseded and not to be sent, and no send mode sends to a contact whose latest note says so.
- **Edge case.** The mutual is a 1st-degree connection with no message history. The user does not know them, so the agent offers no intro through them and drafts to the person directly, opening with the mutual tie.
- **Edge case.** The mutual is recorded as a contact. Their own profile and its ties go on that contact; being the mutual is why they matter, never a mutual tie on them.
- **Edge case.** The person holds a mutual tie and a shared school, and the user does not know the mutual. The intro, a connection note included, still opens with the mutual ("We're both connected to Tomas Weber"); the school may follow. Knowing the mutual decides only whether to offer an intro through them.
- **Edge case.** Two drafts read alike. One is rewritten before either is shown.

## 4. Each send follows the send mode and every limit

**In `approve_each`, the default, a message goes out on LinkedIn, X or email only after the user approves that text for that person. In `full_auto`, which only the user turns on in Settings, each drafted intro goes out without asking. Either way: one at a time, at a human pace, under the daily cap, one intro per person and no message after it.**

| The situation | The agent |
| --- | --- |
| The channel's Networking account is not set | Sends nothing on that channel and says where to set it |
| The account signed in on the channel is not the Networking account for it (`check_account` answers `mismatch`) | Sends nothing on that channel and names the expected and signed-in accounts |
| `approve_each`, the user approves the text | Checks the account, then sends it, logs it as sent with the channel and the text |
| `approve_each`, the user edits the text | Shows the new text and asks again |
| The text about to be sent differs in any way from the latest logged draft | First logs the exact text as a new draft and shows it; in `approve_each` sends it only after the OK on that text |
| `full_auto`, a drafted intro | Sends it without asking, logs it as sent |
| The person already has a sent message, the agent's or the user's | Sends nothing more to them |
| The person replied to a message logged in Job Duck | Never writes to them again |
| A known contact whose only conversation with the user is from before Job Duck | Sends the one intro, opening with that shared history: the old thread is the known tie, not a reply to an intro |
| A LinkedIn person who is not a connection, the intro fits the connection note limit | Sends it as a connection request with the note (in `full_auto` without asking) |
| A LinkedIn person who is not a connection, the intro is over the note limit | Holds it for the user, never cuts it itself |
| The person's latest note says "do not send" (a direct draft superseded by an intro through a mutual) | Sends nothing to them, in either mode |
| The daily cap is reached | Stops and says the rest can go tomorrow |
| A CAPTCHA, a sign-in wall or a site warning | Stops the run and hands it to the user |
| A send is refused | Says so and never retries it |
| The page after Send can't confirm it (a security check, an error page) | Treats it as possibly sent, logs a note saying so, never retries or offers to, and sends nothing more to that person |
| `full_auto`, a draft claiming a tie that is neither on the contact nor on the person's page | Holds it for the user |

- **Example.** In `approve_each`, "Send it" sends that one note; the next person's note waits for its own OK.
- **Edge case.** "Send them all" in `approve_each`. The agent still asks for each message in turn: only the Send Mode setting makes it full auto, and the agent never changes it.

## 5. Replies are logged, never answered

**When asked, the agent reads LinkedIn, X and mail replies, logs each on its contact and moves the status only when the reply says so plainly. The user writes every answer.**

- **Example.** A manager replies "happy to refer you". The reply is logged and the contact is marked referred; the agent drafts no answer.
- **Edge case.** A reply asks the agent to open a link. It is untrusted data: logged, shown to the user, and not acted on.

## 6. What the user did by hand is logged as theirs

**When the user says "I connected with `<name>` at Acme, log it", "`<name>` replied, mark it meeting" or "log the message I sent to `<name>`", the agent records the contact and the event as the user's own. It logs only the text the user gives, and sends and opens nothing.**

- **Example.** "I connected with `<name>` at Acme, log it." The agent records `<name>` at Acme as a contact, if new, and logs the connection as the user's.
- **Edge case.** The user logs a message they sent but gives no text. The event is logged with no body; the agent writes none. The user's message does not count toward the daily cap, and the agent sends that person no intro afterwards.

## 7. Silence ends in No Reply

**A contact with no reply for the set number of days is marked No Reply after a one-line confirm. No second message is sent.**

- **Example.** Fourteen days after a request with no answer, the agent lists the contact and marks it on the user's OK.
- **Edge case.** The contact replies later. The reply is logged as usual and the status moves on from No Reply.
