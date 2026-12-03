# Job Duck docs

These pages are Job Duck's design and the ground truth it is built from. They guide the code: when the code and a page disagree, the code is wrong or the page is rewritten by a decision, never left to drift. They hold the latest design only.

```mermaid
flowchart LR
    I["Idea, from the Human"] --> D
    subgraph D["Design"]
        A["architecture/<br/>space: the parts and what each owns"]
        F["flows/<br/>time: the steps of a job search"]
        A <--> F
    end
    D --> B["Building Job Duck"]
    C["contributing/<br/>how work on this repo is done"] --> B
    B --> R["reference/<br/>what a user types and looks up"]
```

| Folder | Holds | Read it to |
| --- | --- | --- |
| [architecture/](architecture/README.md) | The design in space: the parts, what each owns and how they connect | Learn what Job Duck is and why |
| [flows/](flows/README.md) | The design in time: install, setup, find, apply, track, schedule | Learn what happens when the user asks for something |
| [contributing/](contributing/README.md) | How work on this repo is done: workflow, prompts, tests, UI, releases | Contribute to Job Duck |
| [reference/](reference/README.md) | Every command, tool, setting, profile field and status | Use Job Duck, or look a name up |

## Who reads these docs

| Reader | Reads | Why |
| --- | --- | --- |
| People and agents developing Job Duck, in this repo | Every folder | To build Job Duck to its design |
| A user of Job Duck | [reference/](reference/README.md) only | To install and use it |
| An agent running a user's job search | Nothing here | Its guide is its skills and its tools, never these pages |

- **The docs never ship.** No skill, tool description or message that Job Duck puts in a user's workspace reads or cites a page here. A rule an agent must follow is written into its skill or enforced by a tool.
- **Edge case.** A reference table that the program also needs, such as the profile fields, is generated from the code's one schema, so the page and the program cannot disagree.

## How a page changes

1. **A decision comes first.** The Human and the planner settle a design question and record the decision on its issue.
2. **The page is rewritten in place.** No history, no versions: git holds those.
3. **The code follows.** A task implements the page and names it as its design doc.

- **Example.** The Human decided the profile lives in the store, not in a markdown file. [DATA.md](architecture/DATA.md) was rewritten, and the code change is a task that implements it.
- **Edge case.** The code is ahead of or behind a page. The page marks the part "Planned" with its open issue until the code matches, as [TEMPLATE.md](TEMPLATE.md) says.

Every page follows [TEMPLATE.md](TEMPLATE.md).
