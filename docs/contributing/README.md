# Contributing

How work on this repo is done, by people and by agents. The design the work serves is in [architecture/](../architecture/README.md) and [flows/](../flows/README.md).

```mermaid
flowchart LR
    D["A decision, on an issue"] --> P["The page in docs/ is rewritten"]
    P --> T["A task with a spec"]
    T --> W["Code and tests, on a feature branch"]
    W --> R["Review of the whole branch"]
    R --> PR["One pull request into dev"]
    PR --> REL["A dev build, then a release"]
```

| Page | Read it before you |
| --- | --- |
| [WORKFLOW.md](WORKFLOW.md) | Start any change: issues, branches, tasks, review, merge |
| [CODE.md](CODE.md) | Write TypeScript here: the language rules, no shell scripts, no hard-coded values |
| [PROMPTS.md](PROMPTS.md) | Write or change a skill, a rule or a tool description |
| [TESTING.md](TESTING.md) | Add a test, a test site or a skill evaluation case |
| [UI.md](UI.md) | Touch the dashboard |
| [RELEASE.md](RELEASE.md) | Cut a dev build or a release |

## The rules every change follows

1. **The docs lead.** A change to the design starts as a decision and a rewritten page; the code follows. A change that fits the design needs no page.
2. **One topic, one branch, one pull request.** A refactor is one branch per component.
3. **What code can check, code checks.** A rule that matters is a test, a lint rule or a refusal in a tool, never a sentence in a guide alone.
4. **No personal data in the repo.** Real names, real mail and real applications stay on the contributor's machine. Fixtures are fictional.

- **Example.** A contributor wants a new gate. The decision goes on an issue, [PERMISSIONS.md](../architecture/PERMISSIONS.md) gains the gate, and a task adds it to the engine with its tests.
- **Edge case.** A typo fix in a page changes no fact. It needs no decision; it is a docs task.
