# Statuses

The statuses of an application, the changes between them, and the evidence each change needs. Why a status needs evidence is in [DATA.md](../architecture/DATA.md).

```mermaid
stateDiagram-v2
    [*] --> saved
    [*] --> pending
    saved --> pending
    pending --> saved
    pending --> applied
    pending --> deny_by_candidate
    saved --> applied
    applied --> interviewing
    interviewing --> offered
    offered --> accepted
    saved --> deny_by_candidate
    applied --> deny_by_employer
    applied --> deny_by_candidate
    applied --> no_response
    interviewing --> deny_by_employer
    interviewing --> deny_by_candidate
    interviewing --> no_response
    offered --> deny_by_employer
    offered --> deny_by_candidate
    accepted --> [*]
```

## 1. The statuses

| Status | Means | Open or closed |
| --- | --- | --- |
| `saved` | On the shortlist, not submitted. With a note starting `Not submitted:`, it was held before any form was opened, such as for eligibility, and is left until the user asks for it | Open |
| `pending` | Not submitted: the agent stopped and waits on the user, with a `pending_reason` naming what they must do and a `pending_blocker` saying why (with a `pending_key` naming the question for `answer`; the list is in [MCP_TOOLS.md](MCP_TOOLS.md#5-applications)). Any later status clears all three. Pending applications are shown and cleared by group, with `resolve_pending` | Open |
| `applied` | Submitted, and the site confirmed it | Open |
| `interviewing` | At least one round is recorded | Open |
| `offered` | The employer made an offer | Open |
| `accepted` | The user accepted the offer | Closed |
| `deny_by_employer` | The employer said no, at any stage | Closed |
| `deny_by_candidate` | The user withdrew, declined, or dropped a saved posting | Closed |
| `no_response` | No word after the wait the user set | Closed |

- **Example.** A form the agent could not finish, such as one that needs a code the user was sent, is `pending` with its reason. There is no separate "failed" status: nothing was sent.
- **Edge case.** A closed application is never reopened by mail alone. The user says so, and the change is recorded with their words.

## 2. The evidence each change needs

| To | Evidence |
| --- | --- |
| `saved` | A posting URL the agent opened |
| `applied` | The site's confirmation, quoted; or a receipt by mail |
| `interviewing` | A mail, or the user's word; a round is recorded |
| `offered` | A mail, or the user's word |
| `accepted` | The user's word only |
| `deny_by_employer` | A mail that plainly says so, or the user's word |
| `deny_by_candidate` | The user's word only |
| `no_response` | The wait has passed, and the user agreed or set it to close alone |

- **Example.** `update_status` to `applied` with no quoted confirmation is refused, and the error says what to pass.
- **Edge case.** The user says "I applied myself yesterday". Their word is the evidence, and the note says so.

## 3. Skipping ahead

**A change may skip a stage when the evidence is for the later one. It never moves backwards.**

- **Example.** An offer arrives after one call the user never recorded: `applied` to `offered`.
- **Edge case.** A status was set by mistake. The user corrects it in the dashboard, and the correction is an event like any other.

## 4. Mail outcomes

A mail the agent could not act on at once is kept as an outcome until it is settled.

| Outcome status | Means |
| --- | --- |
| `pending` | Read, not yet matched |
| `matched` | Tied to one application, and acted on |
| `needs_match` | Could fit more than one application; waits on the user |
| `awaiting_confirm` | An interview, assessment or offer mail tied to one application; waits for the user to confirm or dismiss it, unless `[track] auto_apply_interview_signals` is on |
| `dismissed` | The user said it is not about an application |

- **Example.** A rejection that names only a company with two open applications is `needs_match`.
- **Edge case.** A dismissed outcome is kept, so the same mail is not asked about again.

## 5. Contact statuses

A person found for the search has a status of their own, separate from any application. Each change is kept on the contact's timeline with its old and new status.

A contact's role is `recruiter`, `hiring_manager`, `founder`, `employee`, `referrer` (a peer or alum who can refer the user) or `other`. The role is not a status: it never changes by an event.

| Status | Means | Moved by |
| --- | --- | --- |
| `found` | Recorded, nothing drafted yet | `record_contact` |
| `drafted` | A message is drafted for the user to approve | A `drafted` event, from `found` |
| `requested` | The user sent a connection request or first message | A `sent` event, from `found` or `drafted` |
| `connected` | The person accepted the connection request | A `connected` event, from `found`, `drafted`, `requested` or `no_reply` |
| `replied` | The person answered | A `reply` event, from `found`, `drafted`, `requested`, `connected` or `no_reply` |
| `referred` | The person referred the user or offered to | `set_contact_status`, from the reply |
| `meeting` | A call or meeting is agreed | `set_contact_status`, from the reply |
| `declined` | The person said no | `set_contact_status`, from the reply |
| `no_reply` | No answer `[network] no_reply_days` after the last sent message | `set_contact_status`, once `get_network_status` lists the contact |

`set_contact_status` sets any status, for the user's correction too. An event from a status it does not list is kept on the timeline and leaves the status as it is.

- **Example.** An intro is logged as `sent`, then the person answers with a referral: `requested`, then `replied` from the `reply` event, then `referred` by `set_contact_status`.
- **Edge case.** A reply arrives after the contact was set to `declined`: the reply is on the timeline and the status stays `declined`.
