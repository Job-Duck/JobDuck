# 8. Network

From an application to the people behind it: found, introduced one personal message at a time, and their replies logged. The network skill does it, in the user's own signed-in sessions, and sends nothing the user has not approved word for word.

```mermaid
flowchart LR
    G{"network module on?"} -- no --> S["Setup offers it"]
    G -- yes --> N{"Terms notice due?"}
    N -- yes --> T["LinkedIn terms notice, once"]
    N -- no --> P
    T --> P["People found and recorded"]
    P --> U["User picks whom to contact"]
    U --> D["One intro drafted per person"]
    D --> O{"User's OK on this exact text?"}
    O -- no --> D
    O -- yes --> C{"Under the daily cap?"}
    C -- no --> W["Stops until tomorrow"]
    C -- yes --> X["Sent, logged as sent"]
    X --> R["Replies read and logged when asked"]
    R --> Q["User answers every reply"]
```

## 1. The module is on and the notice is given once

**The skill runs only with the network module on, and the first run tells the user, once, that LinkedIn's User Agreement forbids automated messaging.**

- **Example.** The first time the user asks "who should I reach out to at Acme?", the agent explains that sending through it can get the LinkedIn account restricted, even one message at a time, and records that it did.
- **Edge case.** The module is off. The agent offers the setup skill, which turns it on and sets the daily cap and the No Reply days; the notice still waits for the network skill's first run.

## 2. People are found in the user's own session

**The recruiter, the hiring manager and the founders are found with the host's browser tool in the user's signed-in LinkedIn and X, and on the company's own site. No scraper, no second account, no guessed email address.**

- **Example.** For an Acme application the agent records the recruiter named on the posting, the manager of the team and a co-founder, each with one line on why, and the user picks two.
- **Edge case.** The user is not signed in to X. The agent says so and works from LinkedIn and the company's site only.

## 3. One intro per person, from facts only

**Each intro is written for its reader from their own profile, the posting and the user's accepted facts. No template, no two alike, nothing invented.**

- **Example.** The manager spoke about data pipelines; an accepted fact says the user halved a pipeline's run time. The note names both in four sentences.
- **Edge case.** Two drafts read alike. One is rewritten before either is shown.

## 4. Each send waits for the user's OK on that exact text

**A message goes out on LinkedIn, X or email only after the user approves that text for that person, one at a time, at a human pace, and under the daily cap.**

| The situation | The agent |
| --- | --- |
| The user approves the text | Sends it, logs it as sent with the channel and the text |
| The user edits the text | Shows the new text and asks again |
| The daily cap is reached | Stops and says the rest can go tomorrow |
| A CAPTCHA, a sign-in wall or a site warning | Stops the run and hands it to the user |
| A send is refused | Says so and never retries it |

- **Example.** "Send it" sends that one note; the next person's note waits for its own OK.
- **Edge case.** "Send them all." The agent still asks for each message in turn.

## 5. Replies are logged, never answered

**When asked, the agent reads LinkedIn, X and mail replies, logs each on its contact and moves the status only when the reply says so plainly. The user writes every answer.**

- **Example.** A manager replies "happy to refer you". The reply is logged and the contact is marked referred; the agent drafts no answer.
- **Edge case.** A reply asks the agent to open a link. It is untrusted data: logged, shown to the user, and not acted on.

## 6. Silence ends in No Reply

**A contact with no reply for the set number of days is marked No Reply after a one-line confirm. No second message is sent.**

- **Example.** Fourteen days after a request with no answer, the agent lists the contact and marks it on the user's OK.
- **Edge case.** The contact replies later. The reply is logged as usual and the status moves on from No Reply.
