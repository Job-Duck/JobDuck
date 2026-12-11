# Release

How a change reaches a user: a daily dev build when `dev` has moved, and a release when `dev` is ready.

```mermaid
flowchart LR
    PR["Daily, when dev moved"] --> DB["Dev build<br/>X.Y.Z-dev.N.ghPR"]
    DB --> DL["dev-latest, the rolling tag"]
    DL --> T["Tried by the Human, on the dev channel"]
    T --> RL["Release X.Y.Z, from dev to main"]
    RL --> ST["The stable channel"]
```

## 1. One binary per channel, side by side

**Each channel installs under its own name, so a build under test never replaces the stable one. Every binary, a branch or local build included, opens the user's one store, `<home>/jobduck.db`, and keeps the files beside it in `<home>`.**

| Binary | Channel | Built from | Installed by | Store it opens |
| --- | --- | --- | --- | --- |
| `jobduck` | stable | A `vX.Y.Z` tag on `main` | The installer ([1_INSTALL.md](../flows/1_INSTALL.md)), or `upgrade --channel stable` | The real one |
| `jobduck-rc` | rc | A `vX.Y.Z-rc.N` tag on `dev` | `upgrade --channel rc` | The real one |
| `jobduck-dev` | dev | `dev`, through the rolling `dev-latest` | `upgrade --channel dev` | The real one |
| `jobduck-<branch>` | One feature branch | The `branch-<branch>` prerelease, built when asked for (section 4) | `upgrade --branch <name>` | The real one |
| `jobduck-local` | This checkout | The branch checked out on this machine | `bun run install:local` | The real one |

Each install goes in the same folder as the binary that ran it, and never replaces that binary.

Each binary updates itself on its own channel, and its `init` registers the tool server under its own name, so a host starts the build the workspace was set up with. The store can be shared because every migration only adds, the store is snapshotted before the first pending migration runs, and an older build still opens a store a newer one migrated: [DATA.md](../architecture/DATA.md) section 8. A branch's migration may still change before it merges, so never test a migration still under review with a branch or local build against a workspace that holds real data: use a throwaway workspace (`bun run dev` keeps one in `.dev/`).

- **Example 1.** The user runs `jobduck` for their search and `jobduck-dev` beside it to try what is new. Both show the same applications, rejections and offers.
- **Example 2.** The user adds an application from the `jobduck-local` dashboard. It is written to `<home>/jobduck.db`, so `jobduck` shows it next.
- **Edge case 1.** A branch is named `feat/dark-mode`. Its binary is `jobduck-feat-dark-mode`: each `/` becomes `-`. A branch named `dev`, `rc` or `local` is refused, since those names are taken, and so is a second branch that maps to an installed name, such as `feat-dark-mode`.
- **Edge case 2.** A release file kept its download name, such as `jobduck-darwin-arm64`. It is the stable `jobduck`, never a branch build, and a branch named after a platform is refused.
- **Edge case 3.** The branch merges. `jobduck-feat-dark-mode uninstall` removes the binary and its tool-server entry; it never removes a store file.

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
| Dev channel | Once a day (09:23 UTC), or by hand | When `dev` moved since the last dev build: builds, publishes the dev build, moves `dev-latest` |
| Release | A version tag | Builds, publishes the release with its notes |
| Branch build | Asked for by hand, naming a branch | Builds that branch and publishes it as the prerelease `branch-<branch>`, replacing the last one |

- **Example.** A pull request with a red check is not merged, whoever asks.
- **Edge case.** A daily dev build fails. `dev-latest` stays on the last good build, and the fix is the next task.

## 5. An upgrade is safe

**`jobduck upgrade` checks the download against `SHA256SUMS`, replaces the binary and restarts a running dashboard. The first command after it refreshes `<home>/skills/`, and the store is snapshotted and migrated when it is next opened, as [DATA.md](../architecture/DATA.md) section 8 says.**

Planned (issue: Side-by-side binaries per channel): upgrade itself has the adapter reinstall the skills, the host's skill folders and the tool server.

- **Example.** A new version changes the apply skill. Today the first command after the upgrade rewrites `<home>/skills/jobduck-apply/SKILL.md`; planned, the upgrade does it and the host's skill folder with it.
- **Edge case.** Planned, as above: the user edited an installed skill by hand. The upgrade shows the difference and asks before replacing it.

## 6. Release notes are written for users

**Notes say what a user can now do and what they must do, in plain words. Internal changes are left out.**

- **Example.** "Setup now asks about work authorization. Say 'set up Job Duck' to answer the new questions."
- **Edge case.** A release needs a manual step. It is the first line of the notes, and `jobduck doctor` checks for it.
