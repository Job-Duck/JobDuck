# Architecture

The design in space: the parts of Job Duck, what each owns and how they connect. Read the pages in this order; each builds on the ones before it.

```mermaid
flowchart LR
    U["User"] --> H
    subgraph H["Host: the user's own agent"]
        AG["Agent, following Job Duck's skills"]
        BR["Browser tool"]
        ML["Mail connector"]
    end
    subgraph JD["Job Duck"]
        AD["Host adapter"]
        TS["Tool server"]
        EN["Engine: every rule"]
        ST[("Store")]
        DB["Dashboard"]
        AD --- EN
        TS --> EN
        DB --> EN
        EN --> ST
    end
    AG -- tools --> TS
    AD -- "skills, tool server, headless runs" --> H
    BR --> S["Job sites"]
    U --> DB
```

| Order | Page | What it settles |
| --- | --- | --- |
| 1 | [PRINCIPLES.md](PRINCIPLES.md) | The rules every other page follows |
| 2 | [STRUCTURE.md](STRUCTURE.md) | The parts, the repo layout and which part may depend on which |
| 3 | [ADAPTERS.md](ADAPTERS.md) | How Job Duck fits a host, and how a new vendor is added |
| 4 | [DATA.md](DATA.md) | The store: what is kept, where, and what counts as true |
| 5 | [PERMISSIONS.md](PERMISSIONS.md) | Modules and gates: what the agent may do without the user |
| 6 | [MCP.md](MCP.md) | The tool server: the agent's only way into the store |
| 7 | [ENFORCEMENT.md](ENFORCEMENT.md) | How a gate is made to hold: our tools, permits, hooks and the check after the fact |
| 8 | [DASHBOARD.md](DASHBOARD.md) | The user's own window on the store |

## Glossary

One word per thing, in every page, skill, tool description and message.

| Word | Meaning |
| --- | --- |
| **User** | The person looking for a job. In this repo's own workflow, the same person is "the Human". |
| **Host** | The agent program the user runs: Claude Code today; others through an adapter. |
| **Agent** | The host's model at work in the user's workspace, following a skill. |
| **Host adapter** | The one part of Job Duck that knows a host: it installs the skills and the tool server in the host's format and starts headless runs. |
| **Engine** | Job Duck's own logic: the store, the profile schema, the gates, the schedule. It never names a host. |
| **Store** | The local SQLite file that holds the profile, the postings, the applications and their events. |
| **Job Duck home** | The folder that holds the store and `permissions.toml`: `.jobduck/` in the workspace. |
| **Workspace** | The user's dedicated folder for the job search: the Job Duck home, the CVs, the inbox. |
| **Tool server** | The MCP server (`jobduck mcp`) through which an agent reads and writes the store. |
| **Skill** | A prompt file that tells the agent how to do one job: setup, find, apply, track and so on. |
| **Module** | A switch for one area of work: cv, find, track, apply, interview, network. Off until the user turns it on. |
| **Gate** | A point where the agent must stop for the user, or where a tool refuses. |
| **Permit** | The engine's recorded answer that one outside action may run for one application. |
| **Hook** | A program the host runs before a tool call, which may deny it. |
| **Violation** | An action against a gate: a call a hook denied, or a record with no permit behind it. |
| **Posting** | One job advert, identified by its URL. |
| **Application** | The user's relation to one posting, with a status and its events. |
| **Shortlist** | The postings a find run judged a fit, each recorded as a saved application. |
| **Run** | One session of the agent on one job: a find run, an apply run. A scheduled run starts unattended. |
| **Dashboard** | The local web app the user opens to see and edit the store. |
