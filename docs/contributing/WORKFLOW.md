# Workflow

How a change goes from a request to `dev`. The repo is developed with tmb: a planner plans and gates the work, workers write it, a reviewer judges it.

```mermaid
flowchart LR
    I["Issue: the goal, in the Human's words"] --> F["Feature branch, one per topic"]
    F --> T["Task: a spec, in its own worktree"]
    T --> C["Close: the checks pass"]
    C --> T
    C --> RV["Review of the whole branch"]
    RV -- fail --> T
    RV -- pass --> PR["Pull request into dev"]
    PR --> M["Merge, once CI is green"]
```

## 1. Every change starts from an issue

**A goal is recorded as an issue before any work. Each decision about it is recorded on that issue.**

- **Example.** "Keep my own CVs apart from generated ones" is an issue; the folder names are decisions on it.
- **Edge case.** A question is still open. It is a note on the issue and a mark, "Open, for the Human", on the page it affects.

## 2. One branch per topic, cut from dev

**`dev` is the base branch. A topic gets one feature branch, named for the work, and one pull request.**

| Prefix | For |
| --- | --- |
| `feat/` | New behaviour |
| `fix/` | A defect |
| `docs/` | Docs and prompts alone |
| `chore/` | Tooling, structure, dependencies |

- **Example.** The restructure is two branches: the move of the package to the repo root, then the adapters.
- **Edge case.** Two topics touch the same files. They run one after the other; the second is cut after the first merges.

## 3. A task is a spec a stranger could finish

**Each task states its intent, its files, two to five testable criteria and the checks that prove them.**

- **Example.** "The profile's export is valid JSON that `profile import` loads back unchanged [decision on the issue]."
- **Edge case.** A task would pass eight files or five criteria. It is split, and each part names the parts beside it.

## 4. Who writes what

**Code goes to a worker, in the task's own worktree. Docs and prompts are written by the planner. Nobody edits the main folder.**

- **Example.** A change to a skill's words is a docs task; the test case that proves it is a code task on the same branch.
- **Edge case.** A config value that changes what the program does is code, whatever the file's type.

## 5. The checks gate every close

**A task closes only when the project's checks pass on its commit: the tests, the type check and the lint.**

- **Example.** A worker's commit fails one test. The close is refused, and the worker fixes it before reporting.
- **Edge case.** A check fails for a reason outside the task, such as a flaky test. It is fixed in its own task, never skipped.

## 6. One review per branch

**When the topic is done, a reviewer that wrote none of it judges the whole branch against `dev`.**

- **Example.** A blocking finding becomes one task; the branch is reviewed again at its new tip.
- **Edge case.** The Human reviews a branch themself. They record a waiver with their reason, and the pull request opens on it.

## 7. Merging

**The planner merges a pull request into `dev` once it is reviewed and CI is green. Merges are serialized: one at a time, each on a `dev` that holds the last.**

- **Example.** Two branches are ready. The first merges; the second brings `dev` in, passes its checks again, then merges.
- **Edge case.** Work runs in parallel sessions. Each session stops at "ready, pull request opened", and only the planner merges.

## 8. Commits, issues and pull requests

**Commit messages follow Conventional Commits with a type emoji first. Issue titles carry the same emoji.**

| Emoji | Type |
| --- | --- |
| 🐛 | A bug fix |
| ✨ | A feature |
| ⚡ | An improvement |
| 📝 | Docs |
| 🔧 | A chore |
| ✅ | Tests |
| 🔬 | Research |

- **Example.** `✨ feat(profile): export and import the profile as JSON`
- **Edge case.** An issue or pull request body goes out of date. It is edited in place; a comment is for new content only.
