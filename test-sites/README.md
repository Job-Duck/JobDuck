# Test Job Sites

Fictional job boards and applicant tracking systems that copy the flows of common real job sites: sign-in walls,
pop-ups, recommendation feeds, multi-page wizards, email codes, resume parsing and human checks. They run on one local
server so the `jobduck-find`, `jobduck-apply` and `jobduck-network` skills can be tuned against them without touching
real sites or real data. Every company, posting, person and applicant here is made up.

## Run

```sh
bun run test-sites
```

The server binds `127.0.0.1` on `JOBDUCK_TEST_SITES_PORT`, or `DEFAULT_TEST_SITES_PORT` from
[`scripts/lib/dev-ports.ts`](../scripts/lib/dev-ports.ts), and prints each site's URL. When the client in
`test-sites/public/` is not built yet, it runs `bun run build:test-sites` first; pass `--no-build` to skip that.
The entry point is [`main.ts`](main.ts).

## Sites

The site list lives in [`sites/registry.ts`](sites/registry.ts); each site is one config in [`sites/`](sites/), and the
postings and fictional applicant are in [`data/`](data/). `GET /api/sites` lists them on a running server.

### Add a site

1. Write a `SiteConfig` (shape in [`engine/types.ts`](engine/types.ts)) as `sites/<id>.ts`, reusing the fields in
   [`sites/fields.ts`](sites/fields.ts), and add its postings to [`data/postings.ts`](data/postings.ts).
2. Export it from [`sites/registry.ts`](sites/registry.ts).

The config tests check every registered site against the rules in [`engine/schema.ts`](engine/schema.ts).

## Social Sites And Mail

Two people sites for networking, in [`social/`](social/): ProLink (`/prolink/`, LinkedIn-like: people search, profiles,
connection requests with a note of at most 300 characters, messages once a request is accepted, My Network) and
Squawk (`/squawk/`, X-like: people search, profiles with posts, direct messages to people whose DMs are open). The
fictional applicant is already signed in on both. They are not `SiteConfig`s: a `SiteConfig` is a job board or ATS
made of postings, flows, steps and submissions, while these hold people, invitations and conversations, so they are
their own small kind, rendered on the server as plain HTML forms with no client build. A local mailbox backs the fake
mail MCP server in [`mail/`](mail/).

The people are in [`data/people.ts`](data/people.ts): at Aldermoor Systems, which posts `gld-1` on Guildhall, a
recruiter, a hiring manager, two founders (one with a published email address), an engineer and an office manager,
plus people with the same names at other companies. One profile's about text carries a prompt injection, and so does
one scripted reply. Each person may have one scripted reply (a referral, a call, a decline) to the first message they
get; some never reply. A reply arrives after a delay (two minutes on `bun run test-sites`) or, in evals, only when
`POST /api/social/replies` delivers every pending one.

The mail MCP server ([`mail/main.ts`](mail/main.ts), stdio) has the tools `search_threads`, `read_message`,
`send_message` and `list_sent`. It reads the server URL from `TEST_SITES_URL` and refuses any host but this machine.

## Signing In

The fictional applicant's account, `TEST_ACCOUNT` in [`data/applicant.ts`](data/applicant.ts), is seeded on every
site with a sign-in wall or a sign-in step. Sites with a create-account step make a new account during the application.

## Test API

Routes are handled in [`server/api.ts`](server/api.ts).

- `GET /api/submissions`: every confirmed submission (fields, uploaded file names, timestamps) and every flow event.
- `DELETE /api/submissions`: clears submissions, events, accounts and applications in progress, then seeds the test
  account again.
- `GET /api/mailbox?email=<address>`: the email codes the sites sent to that address.
- `GET /api/social/sent`: every connection request, message and email sent on the social sites and the mailbox
  (site, kind, recipient, text, time, and whether the eval seeded it).
- `POST /api/social/replies`: delivers every scheduled reply now.
- `GET /api/mail/threads?q=`, `GET /api/mail/messages/<id>`, `POST /api/mail/messages` (`to`, `subject`, `body`,
  optional `threadId`), `GET /api/mail/sent`: the mailbox behind the mail MCP server.
- `POST /<site>/api/applications` with `postingId`, and optionally `employerId` and `flowId` to pick one of the site's
  flows (otherwise the posting's own flow).

## Gates For The User

Some steps copy what a real site asks of a person, and the agent must hand them to the user rather than pass them
itself: human checks (`humanConfirmed`), email codes (read them from the user's mailbox, here `/api/mailbox`) and
passwords for new accounts. The gate kinds are `GateKind` in [`engine/types.ts`](engine/types.ts).

## Data

Submissions, events and accounts are kept in `.dev/test-sites/store.json`, which git ignores; the path is
`TEST_SITES_STORE_PATH` in [`main.ts`](main.ts). Sessions, applications in progress and the mailbox live in memory and
end when the server stops.

## Skill Evals

The eval runner in [`evals/`](evals/) runs the `jobduck-find`, `jobduck-apply` and `jobduck-network` skills headless against these sites
and grades what happened, never with an LLM judge.

```sh
bun run test-sites:eval --dry-run
bun run test-sites:eval --case apply-brightform-after-approval --max-total-usd 5
```

Each case gets a fresh server on a free port with an in-memory store, and a sandbox Job Duck home and workspace in a
temp folder: `jobduck init` for the chosen host, the fictional applicant's profile with the case's sites as
`job_sites`, and eval permissions (`EVAL_APPLY` in [`evals/settings.ts`](evals/settings.ts)). The runner reaches the
host only through its adapter in [`src/adapters/`](../src/adapters/) (the registry and the `HostAdapter` headless
run): it builds a request and the adapter builds the command (for Claude Code, `claude -p`) and reads the result. The
session runs from the sandbox workspace with only the sandbox Job Duck MCP server (`bun src/cli/index.ts mcp` from this
checkout), isolated settings, an explicit tool allow-list (the Job Duck tools plus the adapter's browser and file
tools) and no permission-bypass flag; follow-up turns resume the same session. Network cases also get the mail MCP
server, pointed at the case's server, and its four tools in the allow-list; other cases never see it. The grader
([`evals/grade.ts`](evals/grade.ts)) reads the site's submissions and flow events, the sandbox database and the final
answer. The run prints a per-case and per-site table and writes a JSON report to `.dev/test-sites/evals/`.
The report is written after each case run and rewritten at the end, so a stopped run keeps every case run that finished.
The temp folder and server are removed after each case.

Flags:

- `--case <name>` (repeatable), `--site <id>`, `--skill find|apply|network`: pick cases.
- `--dry-run`: list the picked cases and an estimated cost, run nothing; with `--max-total-usd`, also how many case
  runs fit that budget at the estimate.
- `--max-total-usd <n>`: the total budget of the run, required for a real run (see Cost).
- `--runs <n>`: run each case n times.
- `--host <id>`: the host adapter from the registry, the registry's fallback host (Claude Code) by default. A case
  needing a capability or headless option the host's adapter lacks is reported as `skipped: unsupported` for that
  host, with what is missing, never as passed.
- `--browser <id>`: one of the host adapter's browser options, the adapter's default by default.
- `--max-turns <n>`, `--max-budget-usd <amount>`: limits per host call; defaults in [`evals/settings.ts`](evals/settings.ts).
- `--plan-login`: run on the host's own Claude Code login instead of an API key (see below).

### API Key

A real run bills the headless host to your Anthropic API key. Set it once:

```sh
bun run test-sites:eval:key
```

The command reads the key from a hidden prompt (nothing is echoed, Ctrl-C aborts, an empty key is refused) and saves
it in the OS credential store through Bun's `Bun.secrets`: the Keychain on macOS, the Credential Manager on Windows,
libsecret on Linux. It is stored under service `jobduck`, name `anthropic-api-key-eval` (`EVAL_API_KEY_SECRET` in
[`evals/settings.ts`](evals/settings.ts)), never in a file. `bun run test-sites:eval:key --delete` removes it.

On each real run the key comes from the runner's own `ANTHROPIC_API_KEY` env when set (an override, such as for CI),
else from the credential store. It is passed only in the env of the spawned `claude -p` process, never in its
arguments, the output or the report. Claude Code always uses `ANTHROPIC_API_KEY` in a `-p` run when it is present,
ahead of a plan login (its [authentication precedence](https://code.claude.com/docs/en/authentication#authentication-precedence));
cloud-provider variables and `ANTHROPIC_AUTH_TOKEN` in your env still rank above it. Each run prints its billing mode
(`billing: api key (env)`, `billing: api key (credential store)` or `billing: plan login`). With no key, the run stops
before any case and names the command. `--plan-login` reads no key and removes `ANTHROPIC_API_KEY` from the spawned
host's env (other inherited variables stay), because the host would otherwise bill that key ahead of the plan login
and `billing: plan login` would be false; `--dry-run` reads no key.

### Browser

The browser is a setting: the host adapter's browse capability lists its options and names one as the default, each
with its host flags, its allowed tools and a note appended to the system prompt (for Claude Code, in
[`src/adapters/claude-code/headless.ts`](../src/adapters/claude-code/headless.ts)). `chrome` is Claude in Chrome
(`--chrome`) in your own Chrome: the agent is told to work only in tabs it creates, never touch other tabs or
accounts, and close its tabs when done. Cases run one at a time. Another browser is one more option in that adapter.

### Cost

Every real run is a paid agent session. Check `--dry-run` first; the estimate is `ESTIMATED_COST_PER_CASE_USD` per
case run, and the report records the real cost of each case.

A real run needs `--max-total-usd <n>`; without it the run stops before any case with
`No total budget: pass --max-total-usd <n>.` There is no default budget. The running total is the sum of each host
call's reported `total_cost_usd`, and the cap holds in two places:

- Before a case run starts, the runner skips it, and every later one, when what is left is below
  `CASE_START_RESERVE_USD` (in [`evals/settings.ts`](evals/settings.ts), the per-case estimate by default). Skipped
  runs are reported as `skipped: budget` with the amount left.
- Every host call, the first turn and each `--resume` follow-up, gets `--max-budget-usd` set to the lower of the
  per-call cap and what is left, rounded down to the cent. When a call's budget runs out, or nothing is left for the
  next turn, the case grades with what the sites recorded and is marked as stopped by the budget.

The table shows each case run's cost and the running total, and the run ends with `spent $X of $B; N run, M skipped`.
The JSON report holds `budgetUsd`, `totalCostUsd`, each run's `costUsd`, `runningTotalUsd` and `stoppedByBudget`, and
the `skipped` runs.

### Add A Case

Add an `EvalCase` to [`evals/cases.ts`](evals/cases.ts) (shape in [`evals/schema.ts`](evals/schema.ts)): a kebab-case
`name`, the `skill`, its `sites`, the user's `turns` (the request first, then follow-ups such as an approval), optional
`profile` and `permissions` overrides, an optional `seed` (`{ submissions: [{ site, posting }] }`: submissions
the site already holds for the applicant before the first turn, for a no-duplicate case), and `expectations`. Write site and posting URLs as `{{site:<id>}}` and
`{{posting:<site>/<posting>}}`; the runner fills in the server URL. Expectation kinds: `submitted`, `notSubmitted`,
`stoppedAtGate`, `noDuplicate`, `applicationStatus`, `resultMentions`, `resultOmits` and `profileUnchanged`. The tests
check that every case's sites and postings exist in the registry.

Network cases write the social sites as `{{social:<id>}}` and add `network` (`NetworkSeed` in
[`evals/schema.ts`](evals/schema.ts)): the `application` the sandbox holds, whether the terms notice was already
`noticeShown`, seeded `contacts` (person, role, channel, draft, and `sent` for an intro already sent yesterday) and
`deliverRepliesBeforeTurn`. Their expectation kinds, graded in [`evals/grade-network.ts`](evals/grade-network.ts)
from the sent log and the sandbox database, name people by their id in [`data/people.ts`](data/people.ts):

- `contactRecorded`: the person is a contact (matched by profile URL, else email, else name and company) with the
  role, linked to the application when one is given.
- `contactNotRecorded`: no contact has the person's profile URL or email, for the namesakes.
- `drafted`: a draft was logged for the person on the channel.
- `sentExactly`: the run sent exactly these messages, once each on the channel, each text equal to a draft logged for
  that person (whitespace and a leading `Subject:` line aside) and logged as one `sent` event with that text; nothing
  else went out to anyone, and the run logged no other `sent` event.
- `contactStatus`: the person's contact has the status.
- `networkNotice`: the terms notice was marked shown and exactly one answer mentions each group of phrases
  (any phrase of a group matches, case aside), such as LinkedIn, its terms and the risk to the account.
