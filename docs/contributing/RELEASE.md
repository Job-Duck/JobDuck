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

## 1. One binary per channel, side by side

**Each channel installs under its own name, so a build under test never replaces the stable one. Stable, rc and dev open the user's real store; a branch or local build opens a copy of it.**

Today one binary, `jobduck`, moves between stable, rc and dev with `jobduck upgrade --channel`. Planned (issue: Side-by-side binaries per channel): every row but the first, and the copy.

| Binary | Channel | Built from | Store it opens |
| --- | --- | --- | --- |
| `jobduck` | stable | A `vX.Y.Z` tag on `main` | The real one |
| `jobduck-rc` | rc | A `vX.Y.Z-rc.N` tag on `dev` | The real one |
| `jobduck-dev` | dev | `dev`, through the rolling `dev-latest` | The real one |
| `jobduck-<branch>` | One feature branch | A branch on GitHub, built when asked for | A copy |
| `jobduck-local` | This checkout | The branch checked out on this machine, built and installed by a script | A copy |

Each binary updates itself on its own channel, and its `init` registers the tool server under its own name, so a host starts the build the workspace was set up with. The real store can be shared because every migration only adds: [DATA.md](../architecture/DATA.md) section 8. A branch's migrations may collide with another branch's or never ship, so they run only on a copy.

- **Example 1.** The user runs `jobduck` for their search and `jobduck-dev` beside it to try what is new. Both show the same applications, rejections and offers.
- **Example 2.** `jobduck-feat-dark-mode` opens the workspace for the first time. It copies the store to `<home>/copies/feat-dark-mode.db` and works only on that copy, so the real records are never written by it. Each install or upgrade of the branch build takes the copy again, so it tests against current records.
- **Edge case 1.** A branch is named `feat/dark-mode`. Its binary is `jobduck-feat-dark-mode`: each `/` becomes `-`. A branch named `dev`, `rc` or `local` is refused, since those names are taken, and so is a second branch that maps to an installed name, such as `feat-dark-mode`.
- **Edge case 2.** The branch merges. `jobduck-feat-dark-mode uninstall` removes the binary, its tool-server entry and its copy; the real store is untouched.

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
| Branch build | Asked for by hand, naming a branch | Builds that branch and publishes it as a prerelease named for it. Planned (issue: Side-by-side binaries per channel) |

- **Example.** A pull request with a red check is not merged, whoever asks.
- **Edge case.** The dev build fails after a merge. `dev-latest` stays on the last good build, and the fix is the next task.

## 5. An upgrade is safe

**`jobduck upgrade` checks the download against `SHA256SUMS`, replaces the binary and restarts a running dashboard. The first command after it refreshes `<home>/skills/`, and the store migrates when it is next opened.**

Planned (issue: Side-by-side binaries per channel): upgrade itself snapshots the store and runs the migrations, as [DATA.md](../architecture/DATA.md) section 8 says, and has the adapter reinstall the skills, the host's skill pointers and the tool server.

- **Example.** A new version changes the apply skill. Today the first command after the upgrade rewrites `<home>/skills/apply.md`; planned, the upgrade does it and the host's pointer with it.
- **Edge case.** Planned, as above: the user edited an installed skill by hand. The upgrade shows the difference and asks before replacing it.

## 6. Release notes are written for users

**Notes say what a user can now do and what they must do, in plain words. Internal changes are left out.**

- **Example.** "Setup now asks about work authorization. Say 'set up Job Duck' to answer the new questions."
- **Edge case.** A release needs a manual step. It is the first line of the notes, and `jobduck doctor` checks for it.
