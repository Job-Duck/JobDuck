# Testing

How Job Duck is proven to work: unit tests for the program, fictional job sites for the browser work, and evaluation cases for the skills.

```mermaid
flowchart TD
    U["Unit tests<br/>every push, free, seconds"] --> CI["CI"]
    TS["Test sites<br/>fictional boards and forms, served locally"] --> EV
    EV["Skill evaluations<br/>a real agent, a throwaway workspace; costs money"] --> RP["A report per case"]
```

## 1. Three layers, by cost

| Layer | Proves | Runs | Costs |
| --- | --- | --- | --- |
| Unit tests | The engine, the tools, the commands, the dashboard's API and components | On every push, and at every task's close | Nothing |
| Test sites | That the sites themselves behave as designed | With the unit tests | Nothing |
| Skill evaluations | That an agent following a skill does the right thing on those sites | On demand, with the Human's go-ahead | Model usage |

- **Example.** A new gate is proven by a unit test on the engine and by one evaluation case that meets it on a test site.
- **Edge case.** A behaviour could be proven by either. The unit test is chosen: it is free and exact.

## 2. A unit test per rule

**Each rule in the engine has a test that fails when the rule is broken. A defect gets a failing test before its fix.**

- **Example.** "A status change to applied without a quoted confirmation is refused" is one test on the tool.
- **Edge case.** A test fails now and then. It is a flaky test: fixed or removed at once, never retried into passing.

## 3. Tests use a real store, never the user's

**A test opens a fresh SQLite file in a temporary folder and runs the real migrations. Nothing is mocked that can be run.**

- **Example.** A tool test calls the tool's handler against a temporary store and reads the rows back.
- **Edge case.** A test needs the network or a host program. It uses a local stand-in behind the same interface, such as a fake adapter.

## 4. Test sites copy shapes, never brands

**`test-sites/` holds fictional job boards and application forms that copy the flows of real ones: sign-in walls, wizards, parsed resumes, one-click apply, eligibility questions.**

- **Example.** One site hides the apply button behind a sign-in; one says "we cannot put you forward" after a visa answer.
- **Edge case.** A real site shows a shape no test site has. A new fictional site is added for the shape before the skill is changed.

## 5. An evaluation case is a scenario with a checked end state

**A case names a skill, a seeded workspace, a prompt and the facts that must hold afterwards in the store and in the files.**

- **Example.** "Apply to a posting that needs a new account, with accounts set to never: the application stays saved, and its note starts `Not submitted:`."
- **Edge case.** The end state alone cannot prove a rule, such as "asked before guessing". The case also checks the transcript for the question.

## 6. Evaluations run through the adapter

**The runner starts each case as a headless session through the host adapter, in a throwaway workspace, and writes a report per case as it finishes.**

- **Example.** A run of the whole suite is stopped halfway. The finished cases' reports are on disk.
- **Edge case.** A case's seed fails. That case is reported as an error, and the others run.

## 7. Evaluations cost money, so they are asked for

**A paid run starts only on the Human's word. The key it uses lives in the operating system's keychain and is never printed, logged or committed.**

- **Example.** A dry run lists the cases and the sessions it would start, for free.
- **Edge case.** CI has no key. It runs the unit tests and the test sites only.

## 8. Fixtures are fictional

**Every name, mail, CV and posting in the repo is made up. Real data is for local tests and stays untracked.**

- **Example.** The seeded profile belongs to a fictional engineer with a fictional employer.
- **Edge case.** A defect shows only on real data. The contributor reproduces it locally, then writes a fictional fixture with the same shape.
