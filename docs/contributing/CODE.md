# Code

The rules for the program's code. Where each file belongs is in [STRUCTURE.md](../architecture/STRUCTURE.md).

```mermaid
flowchart LR
    S["One schema or constant"] --> E["Engine function"]
    E --> A["Tool"]
    E --> B["Dashboard API"]
    E --> C["Command"]
```

## 1. TypeScript on Bun, everywhere

**Every program in the repo is TypeScript: the product, the build, the release and the install scripts. There are no shell scripts.**

- **Example.** The installer for Windows and for macOS is one TypeScript program, compiled per platform.
- **Edge case.** A CI step needs one command. It is a line in the workflow file that calls a TypeScript script.

## 2. No hard-coded values

**A value that could differ lives in one named place: a setting, a constant or a data file. Code reads it from there.**

- **Example.** The cap on applications per run is a setting with a default constant. No skill, test or command repeats the number.
- **Edge case.** A test needs a specific value. It sets it through the same setting; the code under test has no branch for it.

## 3. One implementation per rule

**A rule is written once, in the engine, and every client calls it.**

- **Example.** "A required field is unset" is decided by the profile's schema. The wizard, the tool and the doctor all ask the schema.
- **Edge case.** The same lines appear in two places. The second author extracts them before adding a third.

## 4. Types are strict, and inputs are parsed at the edge

**The compiler runs in strict mode with no `any`. Data from outside (a tool's input, a file, a request) is parsed by a schema once, where it enters.**

- **Example.** A tool's input schema gives the engine a typed value; the engine never checks the shape again.
- **Edge case.** A third-party type is wrong. It is wrapped in one typed function, and the cast lives there alone.

## 5. Code explains itself

**Names carry the meaning. A comment is for a reason the code cannot show.**

- **Example.** `isHeldForUser(application)` needs no comment.
- **Edge case.** A workaround for a host's bug. One line says which bug, with its link.

## 6. Errors say how to fix them

**An error names what failed, why, and the next step. It is written for the reader who will see it: the user or the agent.**

- **Example.** "The store is at migration 14 and this build knows only 12: run `jobduck upgrade`."
- **Edge case.** The failure is unexpected. The error says so, names where the log is, and never invents a cause.

## 7. Cross-platform by default

**Paths, line endings, schedulers and process calls go through one platform module. Nothing assumes one operating system.**

- **Example.** `jobduck schedule install` asks the platform module, which writes a launchd job, a systemd timer or a scheduled task.
- **Edge case.** A feature cannot work on one platform. The command says so there, and the reference page says so too.

## 8. Dependencies are few

**A dependency is added when it is maintained, small for what it gives, and does something the project should not own.**

- **Example.** SQLite comes from the runtime itself. A TOML parser is a dependency.
- **Edge case.** A dependency is wanted for ten lines of logic. The ten lines are written instead.
