# Flows

The design in time: what happens, step by step, when the user asks for something. The parts these flows use are in [architecture/](../architecture/README.md).

```mermaid
flowchart LR
    I["1 Install"] --> S["2 Setup"]
    S --> F["3 Find"]
    F --> A["4 Apply"]
    A --> T["5 Track"]
    T --> F
    S --> C["6 Schedule"]
    C -. "runs unattended" .-> F
    C -. "runs unattended" .-> A
    A -. "a violation or a defect" .-> B["7 Feedback"]
    A --> N["8 Network"]
    N --> T
```

| Order | Page | The user says | It ends when |
| --- | --- | --- | --- |
| 1 | [1_INSTALL.md](1_INSTALL.md) | Runs the installer and `jobduck init` | The workspace exists and the host knows Job Duck |
| 2 | [2_SETUP.md](2_SETUP.md) | "Set up Job Duck" | The profile has every required answer and the chosen modules are on |
| 3 | [3_FIND.md](3_FIND.md) | "Find jobs" | A shortlist is saved in the store and shown |
| 4 | [4_APPLY.md](4_APPLY.md) | "Apply to these" | Each approved application is applied or held with a reason |
| 5 | [5_TRACK.md](5_TRACK.md) | "What's my pipeline?", "I heard back from Acme" | The store matches what the employers have said |
| 6 | [6_SCHEDULE.md](6_SCHEDULE.md) | Runs `jobduck schedule install` | Find, and apply if allowed, run daily with no one at the keyboard |
| 7 | [7_FEEDBACK.md](7_FEEDBACK.md) | Says yes to sending reports, or runs `jobduck feedback` | Each violation and defect is saved, and sent when the user opted in |
| 8 | [8_NETWORK.md](8_NETWORK.md) | "Who should I reach out to at Acme?", "Any replies?" | Each approved intro is sent and logged, and each reply is logged on its contact |

## What every flow shares

1. **It starts from the store.** A run reads the profile and the applications it needs through tools, never from an earlier conversation.
2. **It checks the module first.** A flow whose module is off says how to turn it on, and stops.
3. **It records as it goes.** A step that changes the job search is recorded when it happens, so a run that stops half-way loses nothing.
4. **It ends with a report.** What is now true, what was held and why, and what waits on the user.

- **Example.** An apply run is stopped after three of eight applications. The three are applied in the store; the next run picks up the other five.
- **Edge case.** A flow needs an answer the profile lacks. It asks once, writes the answer to the profile, and no later run asks again.
