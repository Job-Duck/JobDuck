# Release

How a change reaches a user: a dev build from every merged pull request, and a release when `dev` is ready.

```mermaid
flowchart LR
    PR["Pull request merged into dev"] --> DB["Dev build<br/>X.Y.Z-dev.N.ghPR"]
    DB --> DL["dev-latest, the rolling tag"]
    DL --> T["Tried by the Human, on the dev channel"]
    T --> RL["Release X.Y.Z, from dev to main"]
    RL --> ST["The stable channel"]
```

## 1. Two channels

| Channel | Gets | For |
| --- | --- | --- |
| **stable** | Releases: `X.Y.Z` | Every user; the default |
| **dev** | Every dev build, through the rolling `dev-latest` | The Human and testers |

- **Example.** `jobduck upgrade --channel dev` moves a workspace to the newest dev build.
- **Edge case.** A user on dev wants to go back. `jobduck upgrade --channel stable` installs the last release, if the store's migrations allow it; otherwise it says which backup to restore.

## 2. Version numbers

**Releases follow Semantic Versioning. A dev build is the next version, a counter and its pull request: `X.Y.Z-dev.N.gh<PR>`.**

- **Example.** `0.4.0-dev.7.gh114` is the seventh dev build toward 0.4.0, from pull request 114.
- **Edge case.** A change breaks a workspace's format before 1.0. It raises the minor version and ships a migration.

## 3. What a build is

**One binary per platform, with the dashboard's pages and the prompts inside it. Nothing else is installed.**

- **Example.** The macOS, Linux and Windows binaries are built by the same TypeScript script in CI.
- **Edge case.** A platform's build fails. No build is published for any platform, so a version always exists everywhere or nowhere.

## 4. CI gates the merge, and builds after it

| Workflow | Runs on | Does |
| --- | --- | --- |
| CI | Every pull request | Tests, type check, lint, the build |
| Dev channel | A merge into `dev` | Builds, publishes the dev build, moves `dev-latest` |
| Release | A version tag | Builds, publishes the release with its notes |

- **Example.** A pull request with a red check is not merged, whoever asks.
- **Edge case.** The dev build fails after a merge. `dev-latest` stays on the last good build, and the fix is the next task.

## 5. An upgrade is safe

**`jobduck upgrade` backs up the store, replaces the binary, runs the migrations, and has the adapter reinstall the skills and the tool server.**

- **Example.** After an upgrade, the workspace's skills match the binary's prompts exactly.
- **Edge case.** The user edited an installed skill by hand. The upgrade shows the difference and asks before replacing it.

## 6. Release notes are written for users

**Notes say what a user can now do and what they must do, in plain words. Internal changes are left out.**

- **Example.** "Setup now asks about work authorization. Say 'set up Job Duck' to answer the new questions."
- **Edge case.** A release needs a manual step. It is the first line of the notes, and `jobduck doctor` checks for it.
