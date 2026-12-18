# 5. Track

From submitted applications to their outcomes: mail sorted, statuses kept true, interviews prepared and followed up.

Planned (issue: Define the job hunting workflow): matching mail to applications through the host's mail connector, as this page describes. Today the sort-mail skill labels mail, and a status changes by the user's word. A thread that waits on the user, an interview invite or scheduling ask, an assessment, an offer or a recruiter's question, is labelled `Job Duck/Interviews`, `Job Duck/Assessments`, `Job Duck/Offers` or `Job Duck/Recruiters` and kept in the Inbox, unread; the dashboard lists it under Needs You until the user marks it handled or replies, beside the interview rounds of the next 14 days. A kept thread stays in the sort's search, so when a new message arrives it is judged again and returns to Needs You. Upgrading to migration 032 forgets every thread an earlier sort left untouched under the old applications-and-rejections rubric, so the next sort judges that mail, interview invites included, under the new one; filed applications and rejections stay recorded. Each sort searches only mail after the last complete sort started, less one hour; a sort after one that stopped at its thread limit keeps that sort's window, and the first sort searches the whole Inbox.

```mermaid
flowchart LR
    M["Mail, through the host's mail connector"] --> C{"About a known application, and plain?"}
    C -- no --> L["Left untouched"]
    C -- yes --> S["Status changed, mail quoted as evidence"]
    S --> I{"Interview or offer?"}
    I -- yes --> R["Round recorded; prep and follow-ups due"]
    U["User: 'I heard back from Acme'"] --> S
    D["Dashboard: the pipeline"] --- S
```

## 1. Two sources of news

**A status changes because a mail says so or because the user says so. Nothing else moves it.**

- **Example 1.** "Mark Acme as rejected." The agent finds the application, changes the status and notes the user's words.
- **Example 2.** A mail from an employer says "we have decided not to move forward". The agent matches it and closes the application, quoting the line.
- **Edge case.** Weeks pass with no word. An application moves to no response only after the wait the user set, and never on a guess.

## 2. Mail is read through the host's connector

**The agent reads mail with the host's own mail connector, under the user's sign-in. Job Duck stores no mail password and runs nothing inside the mailbox.**

- **Example.** "Sort my job mail" reads recent mail, matches it to applications, and labels what it matched.
- **Edge case.** The host has no mail connector. The mail skills are not installed there, and the user reports outcomes by word.

## 3. Move mail only when certain

**A mail is acted on only when it matches one known application and its meaning is plain. Everything else is left exactly where it is.**

| The mail | The agent |
| --- | --- |
| An application receipt for a known application | Labels it; confirms applied if the store still says saved |
| A plain rejection for a known application | Labels it; closes the application |
| An interview invitation, an assessment or an offer | Labels it and keeps it in the Inbox for the user; records the stage, or asks first, by the user's setting |
| A recruiter's question or outreach | Labels it and keeps it in the Inbox for the user |
| A newsletter, anything unclear | Leaves it untouched |

- **Example.** The marker from the application appears in the mail. The match is certain.
- **Edge case.** The sender and the title fit two applications. The agent asks the user and touches nothing.

## 4. The pipeline is a view of the store

**"What's my pipeline?" is answered from the store, by the agent or in the dashboard, with the same numbers.**

- **Example.** Counts by status, the applications waiting on the user, and the interviews this week.
- **Edge case.** An application is held as saved with a reason. It is listed under "needs you", with the reason, never among the plain saved ones.

## 5. Interviews are rounds with dates

**Each interview is a round on its application: its kind, its time, who it is with.**

- **Example.** "I have a phone screen with Acme on Thursday at 2." The agent records the round, and the interview skill offers to prepare.
- **Edge case.** A round is moved. The round is edited, never duplicated, so its follow-ups move with it.

## 6. Follow-ups come due by rule

**After a round, a thank-you note is due; after a set number of working days with no reply, a follow-up is. The agent drafts, and the user sends.**

- **Example.** The morning after a round, "list what is due" shows the thank-you note with a draft.
- **Edge case.** The user already sent one themself. They say so, the agent records it, and it leaves the list.

## 7. An application ends in a closed status

**Accepted, declined by either side, or no response. A closed application frees its posting.**

- **Example.** The user accepts an offer. The agent records the pay and offers to close the applications still open.
- **Edge case.** A closed employer writes again. The mail is shown to the user; the closed application is not reopened without their word.
