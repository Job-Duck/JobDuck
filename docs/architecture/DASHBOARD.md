# The dashboard

The user's own window on the store: a local web app, opened with `jobduck dashboard`, for seeing the job search and editing the profile without an agent. How its pages are built is in [UI.md](../contributing/UI.md).

```mermaid
flowchart LR
    U["User's browser"] -- "pages" --> W["web/: React pages"]
    W -- "HTTP on this machine" --> S["dashboard/: server and API"]
    S --> EN["Engine"]
    EN --> ST[("Store")]
    AG["Agent"] -- "tools" --> EN
```

## 1. A second client of the same engine

**The dashboard and the agent call the same engine functions. Neither holds data the other cannot see.**

- **Example 1.** The agent records an application; the dashboard shows it on its next refresh.
- **Example 2.** The user fixes a location in the dashboard; the next agent run reads the new value.
- **Edge case.** Both write the same field at once. The profile carries a revision, the later write is refused, and its caller reads again.

## 2. It runs on the user's machine only

**The server listens on the local address, serves pages built into the binary, and calls nothing outside.**

- **Example.** With no network, the dashboard still opens and shows everything.
- **Edge case.** Another program on the machine calls the API. Requests that do not come from the dashboard's own page are refused.

## 3. What the user does there

| View | The user can |
| --- | --- |
| Applications | See every application by status, open its timeline, change a status, add a note |
| Network | See every contact the agent found, filter them by status, channel and role, open a contact's messages and replies, and correct its status |
| Profile | Read and edit every profile field, with the same validation the agent's tools use |
| Setup | Walk through the setup questions as a wizard, and upload a resume or a CV |
| Permissions | See each module and gate, and change one with a click |
| Runs | See each scheduled run: when, what it did, what it cost |

- **Example.** The setup wizard and the setup skill ask the same questions, from the same schema, and either can finish what the other started.
- **Edge case.** A field is unset and required. The profile view marks it, and the applications view says which held applications wait on it.

## 4. Forms come from the schema

**A profile form is rendered from the profile's one schema: its fields, types, options and which are required.**

- **Example.** A new profile field appears in the wizard, the profile view and the agent's tools from one change to the schema.
- **Edge case.** A field needs a custom control, such as a list of experiences. The schema names the control; the page still holds no field list of its own.

## 5. The agent is one click away, never required

**Anything the dashboard does, it does without a model. Where a job needs judgment, the dashboard says which sentence to give the agent.**

- **Example.** "Import this resume" on the setup view stores the file in `inbox/` and tells the user to say "set up Job Duck" in their agent.
- **Edge case.** The user has no agent open. The upload still succeeds, and the next session's first tool call reports the file as waiting.

## 6. The Network page reads the contacts the agent records

**The agent finds people and logs each message through its tools; the Network page shows them, and its only write is the user's own status correction.**

| Route | Answer |
| --- | --- |
| `GET /api/contacts` | `{ contacts, statuses, roles, channels }`: each contact with `last_event_at` and its application's `application_company` and `application_title`; optional query filters `status`, `channel`, `role`, `company`, `application_id` |
| `GET /api/contacts/:id` | The contact with its `events`, oldest first, each with `kind`, `channel`, `body`, `from_status`, `to_status` and `occurred_at` |
| `PUT /api/contacts/:id/status` | Takes `{ status, note? }`, moves the status and records a `status_change` event; answers the contact as `GET /api/contacts/:id` does |
| `GET /api/applications/:id` | Also carries the application's `contacts`, which its sheet lists, each linking to `#network/<contact id>` |

- **Example.** The agent logs a reply; the contact's status becomes Replied and the reply shows in its timeline on the next refresh.
- **Edge case.** The network module is off. The page still lists every contact and the status can still be corrected, as application edits can with the track module off; with no contacts it says the module is off and links to Settings.
- **Edge case.** A message body holds markup. It is shown as plain text, never as HTML, because it is someone else's words.
