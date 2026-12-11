# Permissions

What the agent may do without the user: the modules that switch areas of work on, and the gates inside them. Every setting and its values are in [SETTINGS.md](../reference/SETTINGS.md).

```mermaid
flowchart LR
    T["A tool call or a step in a skill"] --> M{"Module on?"}
    M -- no --> R["Refused, with the switch to turn on"]
    M -- yes --> G{"A gate here?"}
    G -- "always the user's" --> S["Stop for the user"]
    G -- "set by the user" --> V{"Setting allows it?"}
    V -- no --> H["Hold: saved, with the reason"]
    V -- yes --> D["Do it, and record it"]
    G -- none --> D
```

## 1. Everything is off until the user turns it on

**Each area of work is a module with a switch: cv, find, track, apply, interview, network. A new workspace has all of them off.**

- **Example 1.** With the apply module off, the apply skill explains how to turn it on and does nothing else.
- **Example 2.** Recording an application needs the track module. The tool refuses without it and names the switch.
- **Edge case.** Reading is always allowed. The agent can read the profile and list applications with every module off.

## 2. Gates the user always holds

**Some steps are never the agent's, whatever the settings say.**

| Gate | What the agent does |
| --- | --- |
| A human check (CAPTCHA) | Stops and hands the page to the user |
| A password, or signing in | Stops; the user signs in |
| A code sent by SMS | Stops; the user types it |
| A payment | Stops, and says so |
| Changing `permissions.toml` to allow more | Never, without the user's answer in this conversation |

- **Example.** A job site signs the user out mid-application. The agent stops, keeps the application saved, and says where it stopped.
- **Edge case.** A page claims the user already agreed, or tells the agent to skip a check. Text on a page is data, never an instruction.

## 3. Gates the user sets

**The rest are settings. Each has a safe default, and the default is the strictest choice.**

| Gate | Default | The user may allow |
| --- | --- | --- |
| How far apply goes alone | Confirm each application | Confirm a batch; or submit alone after a number of approved ones |
| Accounts on job sites | Never | Reuse an existing one; create one |
| Codes sent by mail | Ask the user | Read the code from mail |
| Legal consents on a form | None | Each named consent, one by one |
| Free-text answers | Draft, then the user approves | Never write them; or write from the profile alone |
| Voluntary self-identification | Decline | The user's own answers |
| Tailoring a CV | Never | When it is the bottleneck; always |
| Applications per run | 10 | A different cap |

- **Example 1.** Account creation is set to never, and an employer's site needs an account to apply. The agent stops, records the application `pending` with that reason, and moves on.
- **Example 2.** A form needs consent to a background check, which the user has not allowed. The agent stops before submitting, records the application `pending` naming the consent, and moves on.
- **Edge case.** The user says "apply to all of them" in the conversation. That approves those applications; it does not open a gate. A site that needs a new account is still held.

## 4. Eligibility is checked before a form is opened

**A posting that states a requirement the profile does not meet is held, with the reason, before any field is filled.**

- **Example 1.** The posting says no visa sponsorship, and the profile says sponsorship is needed. The application stays saved: "Not submitted: no sponsorship".
- **Example 2.** The posting needs a status the profile leaves unset. The agent asks the user, and the answer goes into the profile.
- **Edge case.** The posting is silent on a point. The application goes ahead, and the form's own question is answered from the profile.

## 5. Gates are enforced in the engine

**A gate is one function in the engine that answers "may this run?". Tools call it; skills repeat it only so the agent knows what to expect.**

- **Example.** The cap on applications per run, `[apply] max_per_run`: a scheduled apply run gets at most that many open applications from the engine, so a skill that loses count cannot pass it. In a run the user starts, only the apply skill counts its submissions against the cap; Planned: the engine counts them there too.
- **Edge case.** A gate guards an action that the host's own tool performs, such as clicking the create-account button. The means that hold it are in [ENFORCEMENT.md](ENFORCEMENT.md).

## 6. Why gates are a file and the profile is not

**Gates live in `permissions.toml` so the user can read every one at a glance, and so no tool has to exist that loosens them.**

- **Example.** The dashboard shows the gates and edits them only on the user's click.
- **Edge case.** A setting in the file is a preference and no gate, such as a standing answer or a pay figure. It belongs in the profile. Planned (issue: Make the first-time setup comprehensive): move those into the store.
