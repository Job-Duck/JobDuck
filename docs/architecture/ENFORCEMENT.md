# Enforcement

How a gate is made to hold: which part of Job Duck stops an action, and what is left to a skill. The gates themselves are in [PERMISSIONS.md](PERMISSIONS.md), and each key named here in [SETTINGS.md](../reference/SETTINGS.md).

Planned (issue: Most actions should be MCP, ours or external, instead of pure skills): everything on this page except the module switch and the status checks, which are built.

This page rests on two specifications:

| Specification | What this page takes from it |
| --- | --- |
| [Model Context Protocol](https://modelcontextprotocol.io/) | A tool call is the unit a host can show, allow or deny: "there SHOULD always be a human in the loop with the ability to deny tool invocations". A server may ask the user a question itself (elicitation). A server cannot "see into" other servers; the host controls what crosses between them |
| [Agent Skills](https://agentskills.io/) | A skill is instructions the agent loads when a task matches. The specification gives a skill no way to refuse an action |

```mermaid
flowchart TD
    A["The agent wants to act"] --> K{"What does the action change?"}
    K -- "the store or a local file" --> O["A tool of ours does it"]
    K -- "a job site or a mailbox" --> P["The agent asks a tool of ours for a permit"]
    P --> E{"Engine: does the gate allow it?"}
    E -- no --> H["Held, with the reason, on the record"]
    E -- "the user must approve" --> Q["The tool server asks the user"]
    Q -- declined --> H
    Q -- accepted --> T["Permit recorded"]
    E -- yes --> T
    T --> X["The agent calls the host's own tool"]
    X --> HK{"Hook: a permit on record?"}
    HK -- no --> V["Denied, and recorded as a violation"]
    HK -- yes --> D["The host's tool acts"]
    D --> C["Check after the fact: the record matches the permits"]
```

## 1. A skill instructs, a tool enforces

**A rule that must hold is enforced by something that can refuse. A skill cannot refuse, so it carries the order of the steps and the judgment calls, and nothing else.**

- **Example 1.** "Never submit without the user's approval" is a refusal in the engine. The apply skill only says when to ask for it.
- **Example 2.** A call that needs judgment stays in a skill, as [principle 8](PRINCIPLES.md) says.
- **Edge case.** A rule is in a skill and nowhere else. That is a gap: either a means from section 2 is added, or the page that owns the rule says why none can hold it.

## 2. Three means, strongest first

**Every action that changes something outside the conversation is covered by the strongest means that can reach it.**

| Means | How it holds | What it reaches |
| --- | --- | --- |
| **Our tool does it** | The engine checks the gate and performs the action in one call. There is no other way to do it | The store, and files in the workspace |
| **A permit** | The agent asks a tool of ours before another tool acts. The engine answers and records the answer | Actions done by the host's browser tool or mail connector |
| **A hook** | The host runs Job Duck before a guarded tool call, and Job Duck denies the call when no permit is on record | The same actions, on a host whose adapter installs hooks |

- **Example 1.** Changing a status is our tool, so it cannot happen without its evidence.
- **Example 2.** Submitting a form is done by the host's browser tool. The agent asks for a submit permit first, and the hook denies the browser while no application is open.
- **Edge case.** An action none of the three can reach, such as which button the agent clicks inside an open form. It stays in the skill, an evaluation case tests it, and the check in section 6 catches its trace.

## 3. A permit is asked before an outside action

**A permit is the engine's recorded answer to "may this run, for this application, now?". It names one action and one application, and it expires.**

| Action | The engine checks | Order |
| --- | --- | --- |
| Open an application form | The apply module, the cap per run, eligibility | First |
| Submit an application | Every answer known, and the approval `autonomy` asks for | First |
| Create an account on a job site | `ats_accounts` | First |
| Send mail | The track module, the user's approval | Second |
| Read a code from mail | `email_codes` | Second |
| Move or label mail | `[track] mail`, and exactly one matching application | Third |

- **Example 1.** The agent asks to submit application 12. `autonomy` is `confirm_each`, so the tool server asks the user and records the permit on yes.
- **Example 2.** The agent asks to create an account and `ats_accounts` is `never`. The answer is held, the application's note gets the reason, and no permit exists.
- **Edge case.** The agent asks for a permit, gets one, and the run dies before it acts. The permit expires, and the next run asks again.

## 4. The user's approval is asked by the tool server

**An approval is the user's own answer to a question the tool server asks. The agent's statement that the user agreed is never an approval.**

| The host | How the user is asked |
| --- | --- |
| Supports elicitation | The tool server sends a form with the answers to be submitted; the user accepts, declines or cancels |
| Does not | The host's own permission prompt on the permit tool, which the adapter never pre-approves |
| An unattended run | No one is asked. The application is held as saved, and the dashboard shows it waiting |

- **Example.** With `autonomy` set to `confirm_each`, the user sees the company, the role, the CV and the answers, and chooses accept.
- **Edge case.** A page says the user already agreed. Text on a page is data; only the user's answer to the tool server's question makes a permit.

A question to the user never asks for a password or a code: the protocol forbids it in a form, and those gates stay with the user in the page itself.

## 5. A hook denies what has no permit

**Where the host can run a program before a tool call, the adapter installs one. It is the `jobduck` binary, and it asks the engine the same question a permit tool does.**

- **Example 1.** An apply run calls the browser tool before any application is open. The hook denies the call and says to ask for a permit first.
- **Example 2.** The mail connector's send tool is called with no send permit. The hook denies it.
- **Edge case.** A hook sees the tool's name and its input, never what a click means. It cannot tell the submit button from any other, so the submit itself is held by the permit and caught by section 6.

| Host | Before-tool hook | State |
| --- | --- | --- |
| Claude Code | `PreToolUse` | Documented by the host; to be proven with a working example |
| Codex CLI | `PreToolUse` in `config.toml` | Documented by the host; to be proven |
| Gemini CLI | `BeforeTool` in `settings.json` | Documented by the host; to be proven |

A host with no hook runs with permits and the check after the fact, and `jobduck doctor` says which of the three it has. What an adapter declares is in [ADAPTERS.md](ADAPTERS.md).

## 6. The record is checked after the fact

**Each write that claims an outside action happened is compared with the permits. A claim with no permit behind it is recorded as a violation.**

- **Example 1.** An application is recorded as applied, and no submit permit exists for it. The engine keeps the record, since the store is the truth, and adds a violation.
- **Example 2.** A hook denies a call. That denial is a violation too.
- **Edge case.** The agent asked for a permit, was refused, and stopped. That is the design working and is no violation.

What happens to a violation is in [7_FEEDBACK.md](../flows/7_FEEDBACK.md).

## 7. Job Duck drives no browser and no mailbox

**The outside action is always the host's own tool. Job Duck adds the gate around it and never a second way to do it.**

- **Example.** Job Duck ships no browser driver: the agent browses like the user would, and a driver would break both that principle and the small list of dependencies.
- **Edge case.** The user's host has two mail connectors. The adapter names the one in use; the permit and the hook are the same for both.
