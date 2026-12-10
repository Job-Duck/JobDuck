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
| Applications | See every application by status, as a list or a board; open its timeline; change a status, add a note, a round or a follow-up; add an application by hand with its job description PDF; and see the last scheduled run |
| Jobs | See the postings the agent found, filtered by status |
| Profile | Read and edit every profile field, with the same validation the agent's tools use; review, edit and order the experience facts, and talk to the agent about them |
| Settings | See each module and gate, and change one with a click: applying, salary questions, consents, saved answers, email tracking, scheduled runs and CVs |
| Setup | Walk through the setup questions as a wizard, and upload a resume or a CV |

`jobduck dashboard --view` opens `applications`, `profile`, `facts` (the profile's facts), `settings` or `welcome` (the setup wizard).

- **Example.** The setup wizard and the setup skill ask the same questions, from the same schema, and either can finish what the other started.
- **Edge case.** A field is unset and required. The profile view marks it, and the applications view says which held applications wait on it.

## 4. Forms come from the schema

**A profile form is rendered from the profile's one schema: its fields, types, options and which are required.**

- **Example.** A new profile field appears in the wizard, the profile view and the agent's tools from one change to the schema.
- **Edge case.** A field needs a custom control, such as a list of experiences. The schema names the control; the page still holds no field list of its own.

## 5. The agent is one click away, never required

**Anything the dashboard does, it does without a model, except the Profile chat. Where a job needs judgment, the dashboard says which sentence to give the agent.**

The Profile chat, and augmenting a role from the facts, start the user's own agent host on this machine with only the profile tools, the way a scheduled run does. No model is called by Job Duck itself.

- **Example.** "Import this resume" on the setup view stores the file in `inbox/` and tells the user to say "set up Job Duck" in their agent.
- **Edge case 1.** The user has no agent open. The upload still succeeds, and the next session's first tool call reports the file as waiting.
- **Edge case 2.** No host that can run the Profile chat is set up. The chat says so, and the rest of the dashboard works as before.
