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
