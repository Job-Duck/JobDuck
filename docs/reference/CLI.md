# CLI

The `jobduck` command. The user runs it to install, check and schedule; the agent's everyday work goes through the [tools](MCP_TOOLS.md), not through these commands.

```mermaid
flowchart LR
    I["init"] --> D["doctor"]
    D --> W["dashboard"]
    D --> S["schedule install"]
    U["upgrade"] --> D
    H["The host"] -- starts --> M["mcp"]
```

## 1. Every command, at a glance

| Command | Does |
| --- | --- |
| `jobduck init` | Makes the current folder a workspace: the Job Duck home, the store, `settings.toml`, the folders, and the host's skills and tool server |
| `jobduck doctor` | Checks the workspace and says how to fix each problem |
| `jobduck dashboard` | Starts the dashboard on this machine and opens it |
| `jobduck mcp` | Runs the tool server. The host starts it; the user does not |
| `jobduck profile export [--out <file>]` | Prints every answered profile field as JSON, or writes it to a file |
| `jobduck profile import <file>` | Validates a profile file and loads it into the store |
| `jobduck schedule install` | Adds the daily run to the system's scheduler |
| `jobduck schedule remove` | Removes it |
| `jobduck schedule status` | Shows whether it is installed, when it runs next and how the last run ended |
| `jobduck schedule run` | Runs the scheduled work once, now |
| `jobduck upgrade [version]` | Installs a newer build of this binary, or another channel's or branch's binary beside it: [RELEASE.md](../contributing/RELEASE.md) sections 1 and 5 |
| `jobduck-<branch> uninstall` | Removes a branch or local build: its binary and its tool-server entry, never a store file |

Planned (issue: Feedback command: auto-submit workflow violations to our issue board when the user opts in): `feedback`. Its flow is in [7_FEEDBACK.md](../flows/7_FEEDBACK.md).

Planned (issue: Most actions should be MCP, ours or external, instead of pure skills): `gate`. Its design is in [ENFORCEMENT.md](../architecture/ENFORCEMENT.md).

| Planned command | Does |
| --- | --- |
| `jobduck feedback` | Lists the reports of violations and defects saved on this machine |
| `jobduck feedback show <id>` | Prints one report exactly as it is, or was, sent |
| `jobduck feedback send [id]` | Sends one report, or every kept one, after showing it |
| `jobduck feedback on` / `off` | Turns automatic sending on or off |
| `jobduck gate` | Answers a host's before-tool hook: allow, or deny with the reason. The host starts it; the user does not |

## 2. Rules every command follows

**A command runs in a workspace, prints what is now true, and exits with zero only on success.**

- **Example.** `jobduck doctor` exits non-zero when any check fails, so a script can rely on it.
- **Edge case.** A command is run outside a workspace. The home is `JOBDUCK_HOME`, else the nearest `.jobduck/` from the working folder upward that holds `jobduck.db` or `settings.toml`, skipping one directly in the user's home folder. With none found, the command says so and names `jobduck init` and `JOBDUCK_HOME`.

| Option | On | Does |
| --- | --- | --- |
| `--help` | Every command | Prints the command's usage |
| `--version` | `jobduck` | Prints the build's version |
| `--json` | Commands that report | Prints the report as JSON, for scripts |

## 3. init

**`jobduck init` sets up a workspace for the hosts it finds, or the ones named, and changes nothing it finds already there.**

| Option | Does |
| --- | --- |
| `--hosts <list>` | Comma-separated hosts to set up for: `claude`, `codex`, `gemini`. Without it, every host found on the machine |
| `--home <dir>` | The Job Duck home to use. Without it: `JOBDUCK_HOME`, else an existing home, else `<workspace>/.jobduck` in a dedicated folder |
| `--workspace <dir>` | The workspace folder. Without it, the current folder |
| `--dry-run` | Prints the plan and writes nothing |
| `--diff` | Also prints a unified diff of every file the plan touches |
| `--yes` | Applies without asking |
| `--no-dashboard` | Does not open the setup wizard afterwards |

- **Example.** In an empty folder with Claude Code installed, `jobduck init` ends by naming the next step: open the host here and say "set up Job Duck".
- **Edge case.** No host is found and `--hosts` is absent. The command says so, names `--hosts`, and registers none.

## 4. doctor

**`jobduck doctor` checks the binary, the store and its migrations, `settings.toml`, the installed skills and the merges of customized skills still waiting for the agent, the tool server's registration, the profile's unset required fields and the schedule.**

- **Example.** "settings.toml: unknown key `apply.autonomy_level`; did you mean `apply.autonomy`?"
- **Edge case.** A problem only the user can fix, such as signing in to the host. It is listed under "For you to do", apart from the failures.

## 5. dashboard

| Option | Does |
| --- | --- |
| `--port <n>` | The port to serve on. Without it, 4848, or a free port when 4848 is taken; `0` picks a free port |
| `--no-open` | Starts the server without opening a browser |
| `--print-url` | Prints only the address |
| `--view <name>` | Opens on a page: `applications`, `network`, `profile`, `facts`, `settings` or `welcome` (the setup wizard) |
| `--background` | Reuses the running dashboard or starts one in the background, opens the browser and exits |

Its **CVs** page lists every saved CV (`list_cvs`) and renders the one picked from its parts (`get_cv`). An application's panel shows the CV it was submitted with, the bullets it used, and its submission fields (Applied Via, Approval, Approved At, Confirmation, Confirmation Ref) read-only. **Print / Save PDF** prints only the CV, on Letter paper, through the browser's own print dialog. The dashboard never builds or edits a CV; the agent does, with the cv skill.

Its **Settings** page edits `settings.toml` in tabs that match the pages: **General**, **Applications**, **Jobs** and **CVs**. The Applications, Jobs and CVs pages each have a **Settings** button that opens their tab's settings in a side sheet. The **Mode** card (Full Auto, Balanced, Hands-On, Custom) sits at the top of the **Applications** tab and of the Applications page's sheet. The **CVs** tab's CV Tailoring card, shown while the cv module is on, holds Max Pages (1, 2 or 3) and a Section Order toggle between **Let the Agent Decide** and **Use My Rules**. In rules mode it adds a Default Order and Order Rules. Each rule has comma-separated title keywords and its own order, and every order is sorted with up and down buttons. **Save** writes the `[cv]` keys in [SETTINGS.md](SETTINGS.md) section 6.

Its **Applications** page has a **Sort Mail** button. It runs the sort-mail skill once, headless, on the `[schedule] host` agent, through the agent's mail connector, never a browser. Then it shows how many threads moved to Applications, how many moved to Rejections and how many were left untouched.

- **No connector:** the page names the agent and gives a **How To Connect** link to that agent's guide, and the button reads **Mail Not Connected** until a sort succeeds. For Claude Code, run `claude` in a terminal, type `/mcp`, then sign in to claude.ai Gmail. Job Duck never asks for a mail password.
- **Signed out:** the page says to run `claude auth login`.
- **No mail account:** while `[track] mail_account` is blank the button is disabled and its tooltip says to set it in Applications Settings; the dashboard and the daily run refuse the sort before any agent starts.
- **Wrong account:** the run first checks the Sent folder's From address with `check_account`; when the connector is signed in to another mailbox it moves nothing, and the page says to set the account in Applications Settings or sign the connector in to that account.

The **Network** page names each send channel (Email, LinkedIn, X) whose Networking account is not set, as blocked until it is set in Networking Settings.

The daily run's switch is `[schedule] sort_mail` ([SETTINGS.md](SETTINGS.md) section 7).

- **Example.** `jobduck dashboard` prints the address and serves until stopped.
- **Edge case.** The dashboard listens on this machine only. No option exposes it to the network.

## 6. schedule

| Option | On | Does |
| --- | --- | --- |
| `--time <HH:MM>` | `install` | The local time of the daily run; written to the settings |
| `--mode <find_only\|apply>` | `install` | What the run does; default `find_only` |
| `--host <id>` | `install` | The host the run starts; default the first registered host, else `claude` |
| `--timeout <minutes>` | `run` | Stops the host after this many minutes; default 45 |
| `--json` | `status` | Prints the status as JSON |
| `--dry-run` | `install`, `remove`, `run` | Prints every file and command, or for `run` the host command, without writing or running anything |

`schedule status` also shows the last mail sort: its counts, or why it did not sort. Its `--json` adds `last_mail_sort`. When the agent is signed out, a scheduled run fails with `the agent host is signed out: <fix>`. A sign-in that ends soon is reported, and the run goes on.

- **Example.** `jobduck schedule run --dry-run` is free and safe at any time.
- **Edge case.** The schedule is installed but `[schedule] enabled` is false. The run records itself as skipped and exits with zero.

## 7. upgrade

| Option | Does |
| --- | --- |
| `[version]` | A specific version. Without it, the newest on this binary's channel |
| `--channel <stable\|rc\|dev>` | Another channel installs that channel's binary beside this one; this binary's own channel upgrades it |
| `--branch <name>` | Installs the branch's build as `jobduck-<branch>` beside this one. Not with `[version]` or `--channel` |

- **Example 1.** `jobduck upgrade` checks the download's checksum, replaces the binary and restarts a running dashboard. Planned (issue: Side-by-side binaries per channel): it also reinstalls the skills and runs the doctor.
- **Edge case 1.** The newest build is already installed. The command says so and changes nothing.
- **Example 2.** `jobduck upgrade --branch feat/dark-mode` installs `jobduck-feat-dark-mode` beside `jobduck`.
- **Edge case 2.** `--branch dev`, `rc` or `local`, or a branch that maps to a name another branch installed, is refused before any download.

`bun run install:local`, in a checkout, builds it and installs it as `jobduck-local` beside the `jobduck` on PATH. The names are in [RELEASE.md](../contributing/RELEASE.md) section 1.

`uninstall` is run by a branch or local build only. It removes its tool-server entry from each host's config, then the binary itself. No store file is ever touched.

- **Example.** `jobduck-feat-dark-mode uninstall` once the branch merges.
- **Edge case.** `jobduck`, `jobduck-rc` or `jobduck-dev` uninstall refuses and changes nothing: they open the real store.

## 8. profile

- **Example.** `jobduck profile export --out backup.json`, an edit by hand, then `jobduck profile import backup.json` changes exactly the edited fields.
- **Edge case.** The file fails validation. Nothing is loaded, and each bad field is named with what it expects.
