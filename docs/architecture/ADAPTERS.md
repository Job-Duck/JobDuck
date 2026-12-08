# The host adapter

How Job Duck fits a host, what an adapter must provide, and how a new vendor is added. Claude Code is the first host and the only one supported in full today.

Built: `src/adapters/` holds the contract, the registry and one folder per vendor, and the scheduled run, the evaluation runner and the dashboard's profile chat reach the host through it. Planned (issue: Restructure the repo): install does not yet skip a skill by capability, and init does not yet record the workspace's host; the registry picks the first installed one.

```mermaid
flowchart LR
    subgraph JD["Job Duck"]
        EN["Engine, tools, prompts"]
        RG["Registry"]
        subgraph AD["adapters/"]
            CC["claude-code/"]
            CX["codex/"]
            GM["gemini/"]
            CM["common/"]
        end
        EN --> RG --> AD
    end
    CC --> H1["Claude Code"]
    CX --> H2["Codex CLI"]
    GM --> H3["Gemini CLI"]
```

## 1. One contract, one folder per vendor

**Every host is reached through one interface, `HostAdapter`. A vendor is one folder that implements it.**

- **Example 1.** `src/adapters/claude-code/` holds everything that knows Claude Code: where its skills go, how its tool-server file is written, how a headless session starts, what its browser tool is called.
- **Example 2.** Adding a vendor is: add a folder, implement the interface, register it. No file outside `adapters/` changes.
- **Edge case.** A vendor lacks a capability, such as a browser tool. Its adapter says so, and Job Duck tells the user which skills cannot run there. It never pretends.

## 2. What an adapter provides

**The contract has six parts, and a seventh is planned. A part an adapter cannot provide is declared as missing, never left to fail at run time.**

| Part | What it does | Claude Code |
| --- | --- | --- |
| **Detect** | Finds the host's program on the machine | Looks for `claude` on the path |
| **Install** | Registers the tool server, writes each skill in the host's format, and writes the workspace's agent file that points at them. Run by `jobduck init`; `uninstall` removes the entry. The server is registered under the binary's own name, such as `jobduck-dev`: [RELEASE.md](../contributing/RELEASE.md) section 1. Planned (issue: Side-by-side binaries per channel): `jobduck upgrade` runs it too | Skill files under `.claude/skills/`, the server in `.mcp.json` |
| **Model tiers** | Maps a skill's tier (small, medium, large) to one of the host's models | haiku, sonnet, opus |
| **Capabilities** | Declares what the host can do: browse, read mail, run headless, ask the user a question | All four |
| **Headless run** | Starts one unattended session with a prompt, a tool allowlist, a turn limit and a timeout, and returns its result and cost | `claude -p` |
| **What is left** | Lists the steps only the user can take, such as signing in to the host or allowing a site in the browser | Names the site permission |
| **Hooks** | Installs the host's before-tool hook on the browser tool and the mail connector, so Job Duck can deny a call. Planned (issue: Most actions should be MCP, ours or external, instead of pure skills): [ENFORCEMENT.md](ENFORCEMENT.md) | Not installed yet |

- **Example 1.** A scheduled find run asks the registry for the workspace's adapter and calls its headless run. The engine builds the prompt; the adapter builds the command.
- **Example 2.** `jobduck doctor` asks each adapter what is left and prints it.
- **Edge case.** A host changes its file format. One adapter changes, and its tests fail first.

## 3. Capabilities are declared, and skills are written once

**A skill names a capability, never a vendor's tool. The adapter binds the capability at install time.**

| Capability | A skill says | The adapter supplies |
| --- | --- | --- |
| Browse | "with your browser tool" | The tool's name and how the user grants it a site |
| Mail | "with your mail connector" | The connector's name, or that there is none |
| Ask | "ask the user" | The host's question tool, or plain text |
| Confirm | Nothing: the tool server asks the user | Whether the host supports elicitation. Planned (issue: Most actions should be MCP, ours or external, instead of pure skills): [ENFORCEMENT.md](ENFORCEMENT.md) |
| Headless | Nothing: only the schedule uses it | The command |

- **Example.** The apply skill is one file for every host. On a host with no browser capability, install skips it and says why.
- **Edge case.** A host offers two browser tools. The adapter names one as the default and lists the other as an option; the choice is a setting, never a line in a skill.

## 4. The registry picks the adapter

**The workspace records which host it was set up for. The registry returns that adapter, and nothing else chooses.**

- **Example 1.** `jobduck init` detects the hosts on the machine, asks when there are several, and records the answer.
- **Example 2.** A scheduled run uses the workspace's recorded host.
- **Edge case.** A workspace is set up for two hosts. Each is installed, and one is marked the default for unattended runs.

## 5. What stays out of an adapter

**An adapter translates. It holds no rule about the job search.**

- **Example 1.** "Never create an account" is a gate in the engine and a line in the apply skill. No adapter knows it.
- **Example 2.** File writing, diffing and "show what would change" are in `adapters/common/`, shared by every vendor.
- **Edge case.** An adapter grows a rule of its own, such as a different turn limit for apply. That is a defect: the value belongs in a setting the engine reads.

## 6. The evaluation runner uses the same contract

**Skill evaluations start sessions through the adapter's headless run, so a skill is tested on each host the same way it runs.**

- **Example.** The same case file runs on Claude Code today, and on a second host once its adapter provides headless and browse.
- **Edge case.** A case needs a capability the host lacks. It is reported as skipped for that host, never as passed.
