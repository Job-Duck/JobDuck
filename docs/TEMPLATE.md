# Doc template

What every page in these docs looks like. A good page lets the Human understand a design in minutes: its sections follow the logic of the design, each section goes from high to low, and each rule is one or two plain sentences with examples.

The model page is [PRINCIPLES.md](architecture/PRINCIPLES.md). When in doubt, copy its shape.

## The skeleton

```markdown
# Page title

One or two sentences: what this page covers and who needs it.

(One chart of the whole page, when the page has a flow or a shape.)

## 1. Item name, as a short rule

**The rule in one or two sentences.**

- **Example 1.** The easy, common case.
- **Example 2.** A less obvious case.
- **Edge case.** What happens at the boundary.
```

## The rules

| Rule | Good | Bad |
| --- | --- | --- |
| **One page, one area.** Where a page touches another area, it says so in one line and links to the page that owns it. | "The statuses are in STATUSES.md." | A flow page that also lists every status |
| **Logic chain.** The order of the sections is the order of the design: each builds on those before it. | "The store is the truth" before "A status changes only on evidence" | A gate explained before what it guards |
| **High to low.** Rule first, then the common case, then the edge case. | Rule, Example 1, Example 2, Edge case | A section that opens with a corner case |
| **One item, one rule.** | "An answer comes from the profile or from the user." | A paragraph that holds four rules |
| **Show it.** Every rule has a concrete example. | "The form asks 'Will you need sponsorship?' and the profile has no answer: the agent stops and asks." | "The agent handles unknown answers." |
| **Plain English.** Short sentences, common words, active voice. Name who does what. | "The tool refuses the write." | "The write may be rejected." |
| **One word per thing.** Use the [glossary](architecture/README.md#glossary)'s word every time. | "the store" everywhere | "the store", "the DB", "the database" for one thing |
| **Latest design only.** Rewrite in place. | "The profile lives in the store." | "The profile used to be a markdown file." |
| **Mark what is unbuilt or unsettled.** | "Planned (issue: Restructure the repo)", "Open, for the Human" | Unbuilt design written as if it exists |
| **Name an issue only while it is open.** When the design is built, the mark goes. | A built rule with no mark | "(#114)" after a built rule |
| **One fact, one place.** State a fact once and link to it. | "The gates are in PERMISSIONS.md." | The same list of gates on three pages |

## Which block to use

| The content | Use |
| --- | --- |
| Steps in time, or parts and how they connect | A chart |
| The same questions asked of several things | A table |
| One rule and how it plays out | A sentence and examples |

## File names

- A page is `UPPER_SNAKE.md`; a folder's index is `README.md`.
- A flow page starts with its place in the order, such as `3_FIND.md`.
- **Edge case.** Two flows a user can meet in either order share a number.
