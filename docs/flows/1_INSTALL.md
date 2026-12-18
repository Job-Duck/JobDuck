# 1. Install

From nothing to a workspace the user's host can work in. The commands are in [CLI.md](../reference/CLI.md).

```mermaid
flowchart LR
    A["Installer puts jobduck on the path"] --> B["User makes a folder and runs jobduck init"]
    B --> C["Job Duck home: store and settings.toml"]
    B --> D["Workspace folders: inbox, cv, cover-letters, documents"]
    B --> E["Adapter installs skills and the tool server"]
    E --> F["jobduck doctor: what is left for the user"]
```

## 1. One binary

**The installer downloads the `jobduck` binary for the user's system and puts it on the path. Nothing else is installed.**

- **Example.** The same one-line command works on macOS, Linux and Windows, because the installer is a TypeScript script.
- **Edge case.** The user has no script runner. They download the binary from the releases page instead.

## 2. A dedicated workspace

**The user makes a folder for the job search and runs `jobduck init` in it.**

- **Example.** `~/JobDuck` holds the Job Duck home, the CVs and the inbox, away from the user's code.
- **Edge case.** `jobduck init` runs in a folder that is already a workspace. It changes nothing the user edited, and shows what it would add.

## 3. Init writes three things

**Init creates the Job Duck home, the workspace folders, and the host's files.**

| Step | What appears |
| --- | --- |
| The Job Duck home | An empty store at its newest shape, and `settings.toml` with every module off |
| The workspace folders | `inbox/`, `cv/original/`, `cv/generated/`, `cover-letters/`, `documents/transcript/`, `documents/portfolio/` |
| The host's files | Through the adapter: each skill in the host's format, the tool server's entry, and the agent file that names the Job Duck home |

- **Example.** With Claude Code and Codex CLI both on the machine, init asks which to set up, and which runs unattended.
- **Edge case.** No supported host is found. Init still makes the workspace and says which hosts it supports.

## 4. Doctor says what is left

**`jobduck doctor` checks the workspace and lists every step only the user can take.**

- **Example.** "Allow your browser tool on the job sites you use" and "sign in to your mail connector" are named, each with where to do it.
- **Edge case.** A check fails, such as a store from a newer version. Doctor names the fix and changes nothing itself.

## 5. Upgrade keeps the workspace current

**`jobduck upgrade` replaces the binary. What it does, and what is planned for it, is in [RELEASE.md](../contributing/RELEASE.md) section 5.**

- **Example.** A new version changes the apply skill. The first command after the upgrade refreshes the workspace's copy.
- **Edge case.** The store was written by a newer build. The doctor warns, naming the store's migration version and this build's, and does not fail. It ends with the hint to run `jobduck upgrade`. This build reads the store without migrating it. That is expected when a newer channel is installed beside this one.
