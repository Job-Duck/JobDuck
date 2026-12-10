# Structure

The parts of Job Duck, where each lives in the repo, and which part may depend on which. A contributor reads this before adding a file.

The top-level folders are built. `src/` is sorted into `adapters/`, `cli/`, `dashboard/`, `engine/` and `mcp/`, and the lint rule for the table in section 3 is built (`eslint.config.js`). Temporary (issue: Restructure the repo): `web/` still imports the six schema files `engine/profile/profile-fields`, `engine/posting/fields`, `engine/permissions/modes`, `engine/cv/resume` (the `ResumeJSON` types and `buildResume`) and `engine/profile/profile-skill-schema` (the profile skill categories, statuses, levels and `skillKey`) and `engine/applications/pending-reasons` (the pending reason codes, their labels and the Not Submitted reason), allowed by name, until the dashboard's API serves the schema; and `engine/application/` is not yet split out of `engine/db/`.

```mermaid
flowchart TD
    CLI["cli/"] --> EN
    MCP["mcp/"] --> EN
    DSH["dashboard/"] --> EN
    CLI --> AD["adapters/"]
    AD --> EN["engine/"]
    EN --> ST[("Store")]
    WEB["web/"] -- "HTTP, on this machine" --> DSH
    PR["prompts/"] -. "installed by" .-> AD
```

## 1. The repo, top down

**One package at the repo's root. Each top-level folder has one job.**

```text
JobDuck/
├── docs/          the design: these pages
├── prompts/       the words an agent reads
│   ├── skills/    one skill folder per job: jobduck-setup, jobduck-find, ...
│   └── rules/     rules shared by every skill, and the workspace's agent file
├── src/           the program
│   ├── adapters/  everything that knows a host
│   ├── engine/    Job Duck's own logic
│   ├── mcp/       the tool server
│   ├── cli/       the `jobduck` command
│   └── dashboard/ the dashboard's server and its API
├── web/           the dashboard's pages: React, shadcn/ui, Tailwind
├── test-sites/    fictional job sites, and the skill evaluation runner
├── tests/         unit tests
├── scripts/       build, release and install, in TypeScript
└── templates/     files `jobduck init` writes: app configuration only
```

- **Example 1.** A new skill is one folder in `prompts/skills/`, `jobduck-<name>/SKILL.md` in the Agent Skills layout. Each adapter installs it in its host's format.
- **Example 2.** A new command is one file in `src/cli/commands/`. Its logic lives in the engine, so the dashboard and the tool server can use it too.
- **Edge case.** `web/` has its own package file because it is built by a bundler. It still ships inside the one `jobduck` binary.

## 2. Inside the engine

**The engine is split by what it owns, never by who calls it.**

| Folder | Owns |
| --- | --- |
| `engine/db/` | The store: its connection, its migrations, its queries |
| `engine/profile/` | The profile's one schema, its validation, its import and export |
| `engine/posting/` | Postings: URL identity, the fields read from a page |
| `engine/cv/` | CVs: building the `ResumeJSON` from a CV's parts (`buildResume`, pure, no store), the CV file in the workspace |
| `engine/applications/` | Applications: statuses, events, the marker, dedupe. Today it holds the hand-added applications and their documents; the rest is still in `engine/db/` |
| `engine/permissions/` | Modules and gates: reading `permissions.toml`, answering "may this run?" |
| `engine/schedule/` | Scheduled runs: the plan for a run, the record of each run |
| `engine/onboarding/` | What setup has done and what is left |
| `engine/sources/` | Extra sources of postings beside browsing |
| `engine/release/` | Job Duck's own releases: channels, versions, the release lookup and the checked binary swap |
| `engine/common/` | Helpers every engine folder uses: paths and the home, embedded assets, file writes, time and bytes |

- **Example.** "Is this posting already applied to?" is one function in the engine's applications code. The find skill's tool, the apply skill's tool and the dashboard all call it.
- **Edge case.** A helper is used by two engine folders. It moves to the lower one, or to `engine/common/`; it is never copied.

## 3. Which part may depend on which

**Dependencies point one way: clients to the engine, the engine to the store. The engine imports nothing above it.**

| Part | May import | Never imports |
| --- | --- | --- |
| `engine/` | Itself | `adapters/`, `mcp/`, `cli/`, `dashboard/`, `web/` |
| `adapters/` | `engine/`, itself | `cli/`, `mcp/`, `dashboard/`, `web/` |
| A vendor's folder, such as `adapters/claude-code/` | `engine/`, the rest of `adapters/` | Another vendor's folder; `adapters/registry`, which imports every vendor |
| `mcp/`, `dashboard/` | `engine/` | `adapters/`, `cli/`, `web/`, each other |
| `cli/` | `engine/`; `adapters/registry`, `adapters/host-adapter`, `adapters/headless` and `adapters/common/`; `mcp/`, `dashboard/` (to start them) | A vendor's folder |
| `web/` | Nothing from `src/` but the two schema files named above: it talks to `dashboard/` over HTTP | The rest of `src/` |

- **Example.** `jobduck schedule run` asks the adapter registry for the workspace's host and calls its headless run. The command never mentions a vendor.
- **Edge case.** `web/` and `dashboard/` must agree on the API's types. Planned: the types live in one file that both read, and it holds types only. Today `web/src/lib/types.ts` declares its own copy of the response types, apart from `src/dashboard/api.ts`.
- **Enforced by code.** The `jobduck/import-boundaries` lint rule (`scripts/lib/import-boundary-rule.js`) fails the build on an import that breaks this table. Its rows are `IMPORT_BOUNDARIES` in `eslint.config.js`, with the vendor folders read from `src/adapters/`; `tests/import-boundaries.test.ts` proves each row.

## 4. What ships

**One binary, `jobduck`, for macOS, Linux and Windows. It carries the program, the built dashboard pages, the prompts and the templates.**

- **Example.** `jobduck init` writes the skills from inside the binary. Nothing is fetched at setup.
- **Edge case.** Scripts are TypeScript, run by Bun, so the same script works on all three systems. The repo has no shell scripts.
