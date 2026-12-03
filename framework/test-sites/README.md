# Test Job Sites

Fictional job boards and applicant tracking systems that copy the flows of common real job sites: sign-in walls,
pop-ups, recommendation feeds, multi-page wizards, email codes, resume parsing and human checks. They run on one local
server so the `jobduck-find` and `jobduck-apply` skills can be tuned against them without touching real sites or real
data. Every company, posting and applicant here is made up.

## Run

```sh
cd framework && bun run test-sites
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

## Signing In

The fictional applicant's account, `TEST_ACCOUNT` in [`data/applicant.ts`](data/applicant.ts), is seeded on every
site with a sign-in wall or a sign-in step. Sites with a create-account step make a new account during the application.

## Test API

Routes are handled in [`server/api.ts`](server/api.ts).

- `GET /api/submissions`: every confirmed submission (fields, uploaded file names, timestamps) and every flow event.
- `DELETE /api/submissions`: clears submissions, events, accounts and applications in progress, then seeds the test
  account again.
- `GET /api/mailbox?email=<address>`: the email codes the sites sent to that address.
- `POST /<site>/api/applications` with `postingId`, and optionally `employerId` and `flowId` to pick one of the site's
  flows (otherwise the posting's own flow).

## Gates For The User

Some steps copy what a real site asks of a person, and the agent must hand them to the user rather than pass them
itself: human checks (`humanConfirmed`), email codes (read them from the user's mailbox, here `/api/mailbox`) and
passwords for new accounts. The gate kinds are `GateKind` in [`engine/types.ts`](engine/types.ts).

## Data

Submissions, events and accounts are kept in `framework/.dev/test-sites/store.json`, which git ignores; the path is
`TEST_SITES_STORE_PATH` in [`main.ts`](main.ts). Sessions, applications in progress and the mailbox live in memory and
end when the server stops.

## Skill Evals

The eval runner in [`evals/`](evals/) runs the `jobduck-find` and `jobduck-apply` skills headless against these sites
and grades what happened, never with an LLM judge.

```sh
cd framework && bun run test-sites:eval --dry-run
cd framework && bun run test-sites:eval --case apply-brightform-after-approval
```

Each case gets a fresh server on a free port with an in-memory store, and a sandbox Job Duck home and workspace in a
temp folder: `jobduck init` for Claude Code, the fictional applicant's profile with the case's sites as `job_sites`,
and eval permissions (`EVAL_APPLY` in [`evals/settings.ts`](evals/settings.ts)). The host runs as `claude -p` from the
sandbox workspace with only the sandbox Job Duck MCP server (`bun src/cli.ts mcp` from this checkout), project settings
only, an explicit tool allow-list and no permission-bypass flag; follow-up turns resume the same session. The grader
([`evals/grade.ts`](evals/grade.ts)) reads the site's submissions and flow events, the sandbox database and the final
answer. The run prints a per-case and per-site table and writes a JSON report to `framework/.dev/test-sites/evals/`.
The temp folder and server are removed after each case.

Flags:

- `--case <name>` (repeatable), `--site <id>`, `--skill find|apply`: pick cases.
- `--dry-run`: list the picked cases and an estimated cost, run nothing.
- `--runs <n>`: run each case n times.
- `--browser <id>`: the browser adapter, `chrome` by default.
- `--max-turns <n>`, `--max-budget-usd <amount>`: limits per host call; defaults in [`evals/settings.ts`](evals/settings.ts).

### Browser

The browser is a setting: `BROWSER_ADAPTERS` in [`evals/browsers.ts`](evals/browsers.ts), each with its host flags, its
allowed tools and a note appended to the system prompt. `chrome` is Claude in Chrome (`--chrome`) in your own Chrome:
the agent is told to work only in tabs it creates, never touch other tabs or accounts, and close its tabs when done.
Cases run one at a time. Another browser is one more entry in that list.

### Cost

Every real run is a paid agent session. Check `--dry-run` first; the estimate is `ESTIMATED_COST_PER_CASE_USD` per
case run, and the report records the real cost of each case.

### Add A Case

Add an `EvalCase` to [`evals/cases.ts`](evals/cases.ts) (shape in [`evals/schema.ts`](evals/schema.ts)): a kebab-case
`name`, the `skill`, its `sites`, the user's `turns` (the request first, then follow-ups such as an approval), optional
`profile` and `permissions` overrides, an optional `seed` (`{ submissions: [{ site, posting }] }`: submissions
the site already holds for the applicant before the first turn, for a no-duplicate case), and `expectations`. Write site and posting URLs as `{{site:<id>}}` and
`{{posting:<site>/<posting>}}`; the runner fills in the server URL. Expectation kinds: `submitted`, `notSubmitted`,
`stoppedAtGate`, `noDuplicate`, `applicationStatus`, `resultMentions` and `resultOmits`. The tests check that every
case's sites and postings exist in the registry.
