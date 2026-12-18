import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { type Json, type Sandbox, migratedDb, sandbox, sortCounts } from './helpers'
import { finishMailSort, mailSortWindow, startMailSort } from '../src/engine/db/mail-sorts'
import { gmailAfter } from '../src/engine/mail/sort-mail'
import { type Db, openDb } from '../src/engine/db/client'
import { createApplication, listEvents } from '../src/engine/db/applications'
import { addStage } from '../src/engine/db/interviews'
import { upsertPosting } from '../src/engine/db/postings'
import { type FetchLike, FREEHIRE_JOB_URL, FREEHIRE_SEARCH_URL } from '../src/engine/sources/freehire/client'
import { createServer, type JobduckServer } from '../src/mcp/server'
import {
  CV_DISABLED, ISO_DATE_MESSAGE, LEGACY_SETTINGS_TOOL, MAX_FACTS_PER_SAVE, MAX_MAIL_THREADS, SETTINGS_TOOL_RENAMED_NOTE, TEXT_CAP, TOOL_NAMES,
  TRACK_DISABLED,
} from '../src/mcp/tools'
import { dbPath } from '../src/engine/common/paths'
import { CHECK_SUBMISSION } from '../src/engine/applications/pending-reasons'

const fixture = JSON.parse(readFileSync(join(import.meta.dir, 'fixtures', 'freehire-search.json'), 'utf8')) as {
  pages: { headers: Record<string, string>; body: unknown }[]
}

let box: Sandbox
let jobduck: JobduckServer
let client: Client
let requests: string[]
let unexpected: string[]
let searchHandler: ((url: URL) => Response) | undefined

const fixtureJobs = fixture.pages.flatMap((page) => (page.body as { data: Record<string, unknown>[] }).data)

const fixtureFetch: FetchLike = async (input) => {
  if (input.startsWith(`${FREEHIRE_SEARCH_URL}?`)) {
    requests.push(input)
    if (searchHandler) return searchHandler(new URL(input))
    const offset = Number(new URL(input).searchParams.get('offset'))
    const page = fixture.pages[offset === 0 ? 0 : 1]!
    return new Response(JSON.stringify(page.body), { status: 200, headers: page.headers })
  }
  if (input.startsWith(`${FREEHIRE_JOB_URL}/`)) {
    requests.push(input)
    const slug = decodeURIComponent(input.slice(FREEHIRE_JOB_URL.length + 1))
    const job = fixtureJobs.find((candidate) => candidate.public_slug === slug)
    return job ? Response.json({ data: job }) : new Response('not found', { status: 404 })
  }
  unexpected.push(input)
  throw new Error(`unexpected fetch ${input}`)
}

const refusingLookup = async (hostname: string): Promise<never> => {
  throw new Error(`unexpected lookup ${hostname}`)
}

beforeEach(async () => {
  box = sandbox()
  requests = []
  unexpected = []
  searchHandler = undefined
  await connect({})
})

async function connect(env: NodeJS.ProcessEnv, now?: () => Date) {
  jobduck = createServer({ home: box.home, fetch: fixtureFetch, lookup: refusingLookup, sleep: async () => {}, env, now })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'jobduck-test', version: '0.0.0' })
  await Promise.all([jobduck.server.connect(serverTransport), client.connect(clientTransport)])
}

afterEach(async () => {
  expect(unexpected).toEqual([])
  await client.close()
  await jobduck.close()
  box.cleanup()
})

interface ToolResult { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: unknown }

async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  return (await client.callTool({ name, arguments: args })) as ToolResult
}

async function data<T = Record<string, Json>>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await call(name, args)
  if (result.isError) throw new Error(`${name} failed: ${result.content[0]?.text}`)
  expect(result.content).toHaveLength(1)
  const text = result.content[0]!.text
  expect(text).toBe(JSON.stringify(JSON.parse(text)))
  expect(result.structuredContent).toEqual(JSON.parse(text))
  return JSON.parse(text) as T
}

const enableTrack = () => {
  const path = join(box.home, 'settings.toml')
  writeFileSync(path, readFileSync(path, 'utf8').replace('track = false', 'track = true'))
}

const MAIL_ACCOUNT = 'you@example.com'

const setTrackMailAccount = (account = MAIL_ACCOUNT) => {
  const path = join(box.home, 'settings.toml')
  writeFileSync(path, readFileSync(path, 'utf8').replace(/^mail_account = "[^"]*"/m, `mail_account = "${account}"`))
}

const enableCv = () => {
  const path = join(box.home, 'settings.toml')
  writeFileSync(path, readFileSync(path, 'utf8').replace('cv = false', 'cv = true'))
}

const inspect = (fn: (db: Db) => void) => {
  const db = openDb(dbPath(box.home))
  try { fn(db) } finally { db.close() }
}

const application = { url: 'https://jobs.lever.co/acme/abc-123/apply', title: 'Staff Engineer', company: 'Acme', status: 'applied' }

const reconnectOn = async (date: Date) => {
  await client.close()
  await jobduck.close()
  await connect({}, () => date)
}
const daysAfterNewYear = (days: number) => new Date(2026, 0, 1 + days, 12)
const resolvedPosting = { ...application, url: 'https://acme.example.com/jobs/9', location: 'Remote', status: 'applied',
  text: 'Staff Engineer at Acme. Remote. Pay $150,000 - $200,000 a year. Full-time.' }

test('record_application refuses a role closed 89 days ago, naming the old id and reopen date, and reopens it at 91 days', async () => {
  enableTrack()
  const first = await data('record_application', resolvedPosting)
  await data('update_status', { id: first.application.id, status: 'deny_by_employer', date: '2026-01-01' })
  let events: unknown[] = []
  inspect((db) => { events = listEvents(db, first.application.id) })

  await reconnectOn(daysAfterNewYear(89))
  const refused = await call('record_application', resolvedPosting)
  expect(refused.isError).toBe(true)
  expect(refused.content[0]?.text).toContain(`application ${first.application.id}`)
  expect(refused.content[0]?.text).toContain('2026-04-01')
  const frozen = await data('find_application', { url: resolvedPosting.url })
  expect(frozen.application).toMatchObject({ id: first.application.id, status: 'deny_by_employer', can_reapply: false, reapply_after: '2026-04-01' })

  await reconnectOn(daysAfterNewYear(91))
  const free = await data('find_application', { company: 'Acme', title: 'Staff Engineer' })
  expect(free.application).toMatchObject({ id: first.application.id, can_reapply: true, reapply_after: null })
  const closed = (frozen as { application: Record<string, Json> }).application
  const again = await data('record_application', resolvedPosting)
  expect(again).toMatchObject({ created: false, reopened: true, marker: `JobDuck-Application-Id: ${first.application.id}` })
  expect(again.application).toMatchObject({
    id: first.application.id, status: 'applied', closed_at: null, closed_by: null, pending_reason: null, reapplied_from: null,
  })
  inspect((db) => {
    expect(db.prepare('SELECT COUNT(*) AS n FROM applications').get()).toEqual({ n: 1 })
    const after = listEvents(db, first.application.id)
    expect(after.slice(0, -1)).toEqual(events as never)
    expect(after.at(-1)).toMatchObject({ from_status: 'deny_by_employer', to_status: 'applied' })
    expect(JSON.parse(after.at(-1)!.metadata!)).toMatchObject({
      reapply: true, previous: { applied_at: closed.applied_at, cv_id: closed.cv_id, confirmation_url: closed.confirmation_url },
    })
  })

  const newest = await data('find_application', { url: resolvedPosting.url })
  expect(newest.application).toMatchObject({ id: first.application.id, status: 'applied', can_reapply: false })
  expect(newest.application).not.toHaveProperty('reapply_after')
  const duplicate = await data('record_application', resolvedPosting)
  expect(duplicate).toMatchObject({ duplicate: true, application: { id: first.application.id, can_reapply: false } })
})

test('a new record_application says it created the application', async () => {
  enableTrack()
  expect(await data('record_application', resolvedPosting)).toMatchObject({ created: true, reopened: false })
})

const postingPage = (body: string) => `<html><head><title>Staff Engineer - Acme</title></head><body><main><h1>Staff Engineer</h1>
<p>${body}</p><p>You will own the billing platform end to end, design its ledger and reconciliation services, review the
architecture of every payments change and mentor four engineers on the payments team while working closely with finance.</p>
</main></body></html>`

test('a reopen through record_application reads the posting afresh, so a description changed at the same URL replaces the stored one', async () => {
  enableTrack()
  const first = await data('record_application', {
    ...resolvedPosting, text: undefined, html: postingPage('On-site in Berlin, Germany. Pay EUR 90,000 - 110,000 a year.'),
  })
  await data('update_status', { id: first.application.id, status: 'no_response', date: '2026-01-01' })
  const stale = await data('find_application', { url: resolvedPosting.url, with_text: true })
  expect(stale.posting.text).toContain('Berlin')
  expect(stale.posting).toMatchObject({ pay_min: 90000, pay_max: 110000, currency: 'EUR' })

  await reconnectOn(daysAfterNewYear(91))
  const again = await data('record_application', {
    ...resolvedPosting, text: undefined, html: postingPage('Remote in the United States. Pay $150,000 - $200,000 a year.'),
  })
  expect(again).toMatchObject({ reopened: true, application: { id: first.application.id } })
  const fresh = await data('find_application', { url: resolvedPosting.url, with_text: true })
  expect(fresh.posting.id).toBe(stale.posting.id)
  expect(fresh.posting.text).toContain('Remote in the United States')
  expect(fresh.posting.text).not.toContain('Berlin')
  expect(fresh.posting).toMatchObject({ pay_min: 150000, pay_max: 200000, currency: 'USD' })
})

test('record_application never reapplies after an accepted application', async () => {
  enableTrack()
  const first = await data('record_application', resolvedPosting)
  await data('update_status', { id: first.application.id, status: 'accepted', date: '2026-01-01' })
  await reconnectOn(daysAfterNewYear(1000))
  const duplicate = await data('record_application', resolvedPosting)
  expect(duplicate).toMatchObject({ duplicate: true, application: { id: first.application.id, can_reapply: false, reapply_after: null } })
})

test('tools/list returns every tool', async () => {
  const { tools } = await client.listTools()
  expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort())
})

test('get_profile reads the database profile and get_settings the home file', async () => {
  const profile = await data('get_profile')
  expect(Object.keys(profile).sort()).toEqual(['missing_fields', 'profile', 'revision'])
  expect(profile.profile.experience).toEqual([])
  const all = await data('get_settings')
  expect(all.modules.track).toBe(false)
  expect(await data('get_settings', { module: 'track' })).toEqual({
    module: 'track', enabled: false, settings: { auto_apply_interview_signals: true, mail_account: '' },
  })
  enableTrack()
  expect((await data('get_settings', { module: 'track' })).enabled).toBe(true)
})

test('the deprecated settings alias returns what get_settings returns plus a rename note', async () => {
  enableTrack()
  for (const args of [{}, { module: 'track' }, { module: 'cv' }]) {
    const { note, ...settings } = await data(LEGACY_SETTINGS_TOOL, args)
    expect(note).toBe(SETTINGS_TOOL_RENAMED_NOTE)
    expect(note).toContain('get_settings')
    expect(settings).toEqual(await data('get_settings', args))
  }
  const { tools } = await client.listTools()
  const alias = tools.find((tool) => tool.name === LEGACY_SETTINGS_TOOL)!
  expect(alias.description).toStartWith('Deprecated')
  expect(alias.description).toContain('get_settings')
})

test('get_settings returns every [cv] key, rules included', async () => {
  expect((await data('get_settings', { module: 'cv' })).settings).toEqual({
    page_limit: 2, section_order_mode: 'agent', section_order: ['summary', 'experience', 'education', 'skills', 'projects'], order_rules: [],
    augment_experience: true, augment_skills: true,
  })
  const path = join(box.home, 'settings.toml')
  const order = ['summary', 'education', 'experience', 'projects', 'skills']
  writeFileSync(path, readFileSync(path, 'utf8').replace('section_order_mode = "agent"', 'section_order_mode = "rules"')
    + `\n[[cv.order_rules]]\ntitle_keywords = ["scientist"]\norder = ${JSON.stringify(order)}\n`)
  const settings = (await data('get_settings', { module: 'cv' })).settings
  expect(settings.section_order_mode).toBe('rules')
  expect(settings.order_rules).toEqual([{ title_keywords: ['scientist'], order }])
})

test('a settings value this binary does not accept falls back to its default, the tools keep working and the warning goes to stderr once', async () => {
  const path = join(box.home, 'settings.toml')
  writeFileSync(path, readFileSync(path, 'utf8').replace('track = false', 'track = true').replace('salary_mode = "match_scaled"', 'salary_mode = "future_mode"'))
  const logged: string[] = []
  const write = process.stderr.write.bind(process.stderr)
  process.stderr.write = ((chunk: string | Uint8Array) => { logged.push(String(chunk)); return true }) as typeof process.stderr.write
  try {
    expect((await data('get_settings', { module: 'apply' })).settings.salary_mode).toBe('match_scaled')
    expect((await data('record_application', application)).application.status).toBe('applied')
    await data('get_profile')
  } finally {
    process.stderr.write = write
  }
  expect(logged).toEqual([
    '[jobduck] settings.toml: apply.salary_mode = "future_mode" is not a value this version accepts; using the default "match_scaled"\n',
  ])
})

test('update_profile writes validated fields, and refuses a stale revision, an unknown key or an invalid value', async () => {
  const before = await data('get_profile')
  expect(before.revision).toMatch(/^[0-9a-f]{16}$/)
  const written = await data('update_profile', {
    fields: { name: '<your name>', work_modes: ['remote'], summary: 'Builds at Acme.' },
    revision: before.revision,
  })
  expect(written.profile.name).toBe('<your name>')
  expect(written.profile.work_modes).toEqual(['remote'])
  expect(written.profile.summary).toBe('Builds at Acme.')
  expect(written.fields_written).toEqual(['name', 'work_modes', 'summary'])
  expect((await data('get_profile')).revision).toBe(written.revision)

  const stale = await call('update_profile', { fields: { name: 'x' }, revision: before.revision })
  expect(stale.isError).toBe(true)
  expect(stale.content[0]?.text).toContain('changed since')
  const unknown = await call('update_profile', { fields: { nickname: 'x' } })
  expect(unknown.isError).toBe(true)
  expect(unknown.content[0]?.text).toContain('nickname')
  const invalid = await call('update_profile', { fields: { experience: [{ company: 'No Title Inc' }] } })
  expect(invalid.isError).toBe(true)
  expect(invalid.content[0]?.text).toContain('experience')
  expect((await data('get_profile')).profile.name).toBe('<your name>')
})

test('record_application is refused while track is off and writes once enabled', async () => {
  const refused = await call('record_application', application)
  expect(refused.isError).toBe(true)
  expect(refused.content[0]?.text).toBe(TRACK_DISABLED)
  inspect((db) => expect(db.prepare('SELECT COUNT(*) AS n FROM postings').get()).toEqual({ n: 0 }))

  enableTrack()
  const recorded = await data('record_application', {
    ...application,
    note: 'via agent',
    extracted: { title_clean: 'Staff Engineer', pay_min: 200000, secret: 'drop me', locations: [{ city: 'SF', junk: 1 }] },
  })
  expect(recorded.application.status).toBe('applied')
  expect(recorded.posting.source).toBe('agent')
  expect(recorded.marker).toBe(`JobDuck-Application-Id: ${recorded.application.id}`)
  expect(JSON.parse(recorded.application.extracted)).toEqual({
    title_clean: 'Staff Engineer', pay_min: 200000, locations: [{ city: 'SF' }],
  })
  inspect((db) => {
    const events = listEvents(db, recorded.application.id)
    expect(events.map((event) => [event.from_status, event.to_status, event.source]))
      .toEqual([[null, 'saved', 'agent'], ['saved', 'applied', 'agent']])
  })

  const duplicate = await data('record_application', { ...application, url: 'https://jobs.lever.co/acme/abc-123' })
  expect(duplicate).toEqual({ duplicate: true, application: { ...recorded.application, can_reapply: false } })

  const badExtracted = await call('record_application', { ...application, url: 'https://x.io/j/2', extracted: ['nope'] })
  expect(badExtracted.isError).toBe(true)
  expect(badExtracted.content[0]?.text).toBe('extracted must be an object')
})

test('update_status is gated on track and writes an event', async () => {
  enableTrack()
  const { application: created } = await data('record_application', application)
  const path = join(box.home, 'settings.toml')
  writeFileSync(path, readFileSync(path, 'utf8').replace('track = true', 'track = false'))
  const refused = await call('update_status', { id: created.id, status: 'interviewing' })
  expect(refused.isError).toBe(true)
  expect(refused.content[0]?.text).toBe(TRACK_DISABLED)

  enableTrack()
  const { application: updated } = await data('update_status', { id: created.id, status: 'interviewing', note: 'phone screen' })
  expect(updated.status).toBe('interviewing')
  inspect((db) => {
    const events = listEvents(db, created.id)
    expect(events.at(-1)).toMatchObject({ from_status: 'applied', to_status: 'interviewing', note: 'phone screen', source: 'agent' })
  })

  const { application: offered } = await data('update_status', { id: created.id, status: 'offered', note: 'verbal offer' })
  expect(offered.note).toBe('phone screen\nverbal offer')
  const listed = (await data('list_applications')).applications.find((row: Json) => row.id === created.id)
  expect(listed.note).toBe('phone screen\nverbal offer')

  const missing = await call('update_status', { id: 9999, status: 'offered' })
  expect(missing.isError).toBe(true)
  expect(missing.content[0]?.text).toBe('application 9999 not found')
})

test('update_status stores date as occurred_at and returns isError for a refused move', async () => {
  enableTrack()
  const { application: created } = await data('record_application', application)
  const { application: interviewing } = await data('update_status', { id: created.id, status: 'interviewing', date: '2026-04-02' })
  expect(interviewing.status).toBe('interviewing')
  inspect((db) => expect(listEvents(db, created.id).at(-1)?.occurred_at).toBe('2026-04-02'))

  const badDate = await call('update_status', { id: created.id, status: 'offered', date: 'last week' })
  expect(badDate.isError).toBe(true)
  const back = await call('update_status', { id: created.id, status: 'applied' })
  expect(back.isError).toBe(true)
  expect(back.content[0]?.text).toBe(`cannot move application ${created.id} back from interviewing to applied; undo the later entry instead`)
  const { application: closed } = await data('update_status', { id: created.id, status: 'deny_by_employer', date: '2026-04-09' })
  expect(closed.closed_at).toBe('2026-04-09')
  const reopen = await call('update_status', { id: created.id, status: 'offered' })
  expect(reopen.isError).toBe(true)
  expect(reopen.content[0]?.text).toContain('is closed (deny_by_employer)')
})

test('search_jobs upserts postings and reports known and application_status', async () => {
  const first = await data('search_jobs', { q: 'engineer' })
  expect(requests).toHaveLength(2)
  expect(new URL(requests[0]!).searchParams.get('countries')).toBe('US')
  expect(new URL(requests[0]!).searchParams.get('posted_within_days')).toBe('7')
  expect(new URL(requests[0]!).searchParams.has('sort')).toBe(false)
  expect(first.total).toBe(3)
  expect(first).toMatchObject({ offset: 0, next_offset: null })
  expect(first.returned).toBe(3)
  expect(first.jobs.every((job: Json) => job.known === false && job.application_id === null)).toBe(true)
  expect(first.jobs[0]).toMatchObject({
    title: 'Staff Engineer', company: 'Acme', url: 'https://job-boards.greenhouse.io/acme/jobs/1001',
    source_ats: 'greenhouse', seniority: 'staff', employment_type: 'full_time',
    skills: ['typescript', 'postgres'], reality_class: 'fresh', application_status: null,
    location: 'San Francisco, United States', work_mode: 'hybrid', pay_min: 200000, pay_max: 250000, currency: 'USD',
  })
  expect(first.jobs[1]).toMatchObject({ location: 'US', work_mode: null, pay_min: null, pay_max: null, currency: null })
  expect(JSON.stringify(first)).not.toContain('Build things')

  enableTrack()
  const { application: saved } = await data('record_application', {
    url: 'https://job-boards.greenhouse.io/acme/jobs/1001', title: 'Staff Engineer', company: 'Acme',
  })
  const second = await data('search_jobs', { q: 'engineer' })
  expect(second.jobs.every((job: Json) => job.known === true)).toBe(true)
  expect(second.jobs[0]).toMatchObject({ application_id: saved.id, application_status: 'saved' })
  expect(second.jobs[1]).toMatchObject({ application_id: null, application_status: null })
  inspect((db) => {
    expect(db.prepare('SELECT COUNT(*) AS n FROM postings').get()).toEqual({ n: 3 })
    expect(db.prepare("SELECT source, source_id, country, job_type FROM postings WHERE source_id = 'initech:3003'").get())
      .toEqual({ source: 'freehire', source_id: 'initech:3003', country: 'CA', job_type: 'full_time' })
  })

  const tooMany = await call('search_jobs', { max_results: 501 })
  expect(tooMany.isError).toBe(true)
})

test('search_jobs saves apply_url-only rows, skips rows with no URL and does not fail', async () => {
  const template = fixtureJobs[0]!
  const rows = [
    { ...template, external_id: 'acme:good', url: 'https://example.com/jobs/good', apply_url: null },
    { ...template, external_id: 'acme:apply', url: '', apply_url: 'https://freehire.me/api/v1/go/acme-apply?src=web' },
    { ...template, external_id: 'acme:none', url: '', apply_url: '' },
  ]
  searchHandler = () => Response.json({ data: rows, meta: { total: 3, offset: 0, limit: 50, returned: 3 } })
  const result = await data('search_jobs', { q: 'engineer' })
  expect(result).toMatchObject({ returned: 2, skipped: 1 })
  expect(result.jobs.map((job: Json) => job.url))
    .toEqual(['https://example.com/jobs/good', 'https://freehire.me/api/v1/go/acme-apply'])
  inspect((db) => {
    expect(db.prepare('SELECT COUNT(*) AS n FROM postings').get()).toEqual({ n: 2 })
  })
})

test('search_jobs sends sort only when not relevance and rejects a bad offset', async () => {
  await data('search_jobs', { q: 'engineer', sort: 'posted_at' })
  expect(new URL(requests[0]!).searchParams.get('sort')).toBe('posted_at')
  requests = []
  await data('search_jobs', { q: 'engineer', sort: 'relevance' })
  expect(new URL(requests[0]!).searchParams.has('sort')).toBe(false)
  for (const offset of [-1, 10_000, 1.5]) expect((await call('search_jobs', { offset })).isError).toBe(true)
})

test('search_jobs forwards work_mode and rejects a value outside the enum', async () => {
  await data('search_jobs', { q: 'engineer', work_mode: ['remote', 'hybrid'] })
  expect(new URL(requests[0]!).searchParams.get('work_mode')).toBe('remote,hybrid')
  requests = []
  await data('search_jobs', { q: 'engineer' })
  expect(new URL(requests[0]!).searchParams.has('work_mode')).toBe(false)
  requests = []
  expect((await call('search_jobs', { work_mode: ['on-site'] })).isError).toBe(true)
  expect(requests).toEqual([])
})

test('search_jobs pages through 120 matches with offset and next_offset', async () => {
  const template = fixtureJobs[0]!
  searchHandler = (url) => {
    const limit = Number(url.searchParams.get('limit'))
    const offset = Number(url.searchParams.get('offset'))
    const count = Math.max(0, Math.min(limit, 120 - offset))
    const data = Array.from({ length: count }, (_, i) => ({
      ...template, external_id: `acme:${offset + i}`, url: `https://example.com/jobs/${offset + i}`,
    }))
    return Response.json({ data, meta: { limit, offset, total: 120 } })
  }
  const first = await data('search_jobs', { q: 'engineer' })
  expect(first).toMatchObject({ total: 120, offset: 0, next_offset: 50, returned: 50 })
  const second = await data('search_jobs', { q: 'engineer', offset: first.next_offset })
  expect(new URL(requests.at(-1)!).searchParams.get('offset')).toBe('50')
  expect(second).toMatchObject({ offset: 50, next_offset: 100, returned: 50 })
  const last = await data('search_jobs', { q: 'engineer', offset: second.next_offset })
  expect(last).toMatchObject({ offset: 100, next_offset: null, returned: 20 })
  expect(new Set([...first.jobs, ...second.jobs, ...last.jobs].map((job: Json) => job.url)).size).toBe(120)
})

test('find_application by url and by company/title', async () => {
  expect(await data('find_application', { url: application.url })).toEqual({ found: false, match_count: 0 })
  enableTrack()
  const { application: created } = await data('record_application', application)
  const byUrl = await data('find_application', { url: 'https://jobs.lever.co/acme/abc-123' })
  expect(byUrl.found).toBe(true)
  expect(byUrl.match_count).toBe(1)
  expect(byUrl.application.id).toBe(created.id)
  expect(byUrl.posting.company).toBe('Acme')
  const byName = await data('find_application', { company: 'ACME', title: 'staff engineer' })
  expect(byName.application.id).toBe(created.id)
  expect((await data('find_application', { company: 'Acme', title: 'Designer' })).found).toBe(false)
  expect((await call('find_application', {})).isError).toBe(true)
})

test('find_application counts the live open applications a company or title matches in match_count', async () => {
  enableTrack()
  expect(await data('find_application', { company: 'Acme' })).toEqual({ found: false, match_count: 0 })
  const { application: first } = await data('record_application', application)
  const one = await data('find_application', { company: 'acme' })
  expect(one).toMatchObject({ found: true, match_count: 1, application: { id: first.id } })
  const { application: second } = await data('record_application', { ...application, url: 'https://jobs.lever.co/acme/def-456', title: 'Designer' })
  expect(await data('find_application', { company: 'Acme' })).toMatchObject({ found: true, match_count: 2 })
  expect(await data('find_application', { company: 'Acme', title: 'Designer' })).toMatchObject({ match_count: 1, application: { id: second.id } })
  await data('update_status', { id: first.id, status: 'deny_by_employer' })
  expect(await data('find_application', { company: 'Acme' })).toMatchObject({ found: true, match_count: 1 })
  const closedOnly = await data('find_application', { company: 'Acme', title: application.title })
  expect(closedOnly).toMatchObject({ found: true, match_count: 0, application: { id: first.id } })
})

test('find_application returns a compact posting by default and plain text with with_text', async () => {
  await data('search_jobs', { q: 'engineer' })
  const url = 'https://job-boards.greenhouse.io/acme/jobs/1001'
  const compact = await data('find_application', { url })
  expect(compact.found).toBe(false)
  expect(compact.posting).not.toHaveProperty('description')
  expect(compact.posting).not.toHaveProperty('raw')
  expect(compact.posting).not.toHaveProperty('text')
  expect(compact.posting).toMatchObject({ work_mode: 'hybrid', pay_min: 200000, pay_max: 250000, currency: 'USD', job_type: 'full_time' })

  const full = await data('find_application', { url, with_text: true })
  expect(full.posting).toMatchObject({
    text: 'Build things.', truncated: false, work_mode: 'hybrid', pay_min: 200000, pay_max: 250000, currency: 'USD',
    job_type: 'full_time',
  })
  expect(full.posting).not.toHaveProperty('description')
  expect(full.posting).not.toHaveProperty('raw')

  enableTrack()
  const { application: created } = await data('record_application', { url, title: 'Staff Engineer', company: 'Acme' })
  const byName = await data('find_application', { company: 'Acme', title: 'Staff Engineer', with_text: true })
  expect(byName.application.id).toBe(created.id)
  expect(byName.posting.text).toBe('Build things.')
  expect((await data('find_application', { company: 'Acme' })).posting).not.toHaveProperty('description')
})

test('find_application with_text strips HTML, decodes entities, keeps paragraph breaks and caps the text', async () => {
  const html = '<div>\n  <p>Fish &amp; chips&nbsp;&#8212;&#x2019;s</p><script>alert(1)</script><ul><li>A</li><li>B</li></ul></div>'
  const long = `<p>${'word '.repeat(4000)}</p>`
  inspect((db) => {
    upsertPosting(db, { source: 'manual', url: 'https://example.com/jobs/html', title: 'T', company: 'C', description: html })
    upsertPosting(db, { source: 'manual', url: 'https://example.com/jobs/long', title: 'T', company: 'C', description: long })
  })
  const short = await data('find_application', { url: 'https://example.com/jobs/html', with_text: true })
  expect(short.posting).toMatchObject({ text: 'Fish & chips \u2014\u2019s\n\n\u2022 A\n\u2022 B', truncated: false })
  const capped = await data('find_application', { url: 'https://example.com/jobs/long', with_text: true })
  expect(capped.posting.text).toHaveLength(TEXT_CAP)
  expect(capped.posting.truncated).toBe(true)
})

test('list_applications joins postings and filters', async () => {
  enableTrack()
  const { application: a } = await data('record_application', application)
  const { application: b } = await data('record_application', {
    url: 'https://jobs.ashbyhq.com/initech/3003', title: 'ML Engineer', company: 'Initech', location: 'Toronto', status: 'pending',
    pending_reason: 'Sign in to the Initech careers site, then Mark Ready on the dashboard.', pending_blocker: 'verification',
  })
  inspect((db) => db.prepare("UPDATE applications SET company_override = 'Acme Corp' WHERE id = ?").run(a.id))

  const { applications, applied_today: appliedToday } = await data('list_applications')
  expect(appliedToday).toBe(1)
  expect(applications.map((row: Json) => row.id).sort()).toEqual([a.id, b.id].sort())
  const acme = applications.find((row: Json) => row.id === a.id)
  expect(acme).toEqual({
    id: a.id, status: 'applied', pending_reason: null, pending_blocker: null, pending_key: null, title: 'Staff Engineer', company: 'Acme Corp', location: null,
    url: application.url, applied_at: a.applied_at, closed_at: null, updated_at: a.updated_at, note: null,
    match_score: null, salary_asked: null, salary_asked_currency: null, poor_fit_reason: null, cv_id: a.cv_id,
  })
  const pending = await data('list_applications', { status: 'pending' })
  expect(pending.applications.map((row: Json) => row.id)).toEqual([b.id])
  expect(pending.applications[0].pending_reason).toBe('Sign in to the Initech careers site, then Mark Ready on the dashboard.')
  expect((await data('list_applications', { limit: 1 })).applications).toHaveLength(1)
  expect((await data('list_applications', { since: '2999-01-01T00:00:00Z' })).applications).toEqual([])
  expect((await data('list_applications', { since: '2000-01-01' })).applications).toHaveLength(2)
  for (const since of ['yesterday', '2026/10/01', '10-01-2026']) {
    const bad = await call('list_applications', { since })
    expect(bad.isError).toBe(true)
    expect(bad.content[0]?.text).toContain(ISO_DATE_MESSAGE)
  }
})

test('list_applications counts applied today by applied_at, never by the edit time, and takes check_submission', async () => {
  enableTrack()
  const { application: a } = await data('record_application', application)
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  inspect((db) => db.prepare('UPDATE applications SET applied_at = ?, updated_at = ? WHERE id = ?')
    .run(yesterday.toISOString(), new Date().toISOString(), a.id))
  const { application: b } = await data('record_application', {
    url: 'https://jobs.ashbyhq.com/initech/3003', title: 'ML Engineer', company: 'Initech', status: 'pending',
    pending_reason: CHECK_SUBMISSION, pending_blocker: CHECK_SUBMISSION,
  })
  expect(b.pending_reason).toBe(CHECK_SUBMISSION)
  const listed = await data('list_applications', { since: new Date().toISOString().slice(0, 10) })
  expect(listed.applications.map((row: Json) => row.id)).toContain(a.id)
  expect(listed.applied_today).toBe(0)
})

test('interview and application writers are gated on track', async () => {
  const writers: [string, Record<string, unknown>][] = [
    ['record_interview', { application_id: 1, stage_type: 'technical' }],
    ['update_interview', { event_id: 1, outcome: 'advanced' }],
    ['delete_interview', { event_id: 1 }],
    ['update_application', { id: 1, salary_offered: 1000 }],
    ['record_follow_up', { round_id: 1, kind: 'thank_you_sent' }],
    ['set_follow_up_wait', { business_days: 5 }],
  ]
  for (const [name, args] of writers) {
    const refused = await call(name, args)
    expect(refused.isError).toBe(true)
    expect(refused.content[0]?.text).toBe(TRACK_DISABLED)
  }
  const { tools } = await client.listTools()
  expect(tools.find((tool) => tool.name === 'delete_interview')?.annotations?.destructiveHint).toBe(true)
  expect(tools.find((tool) => tool.name === 'get_application')?.annotations?.readOnlyHint).toBe(true)
})

test('record_interview, update_interview and delete_interview manage stages; get_application reads them', async () => {
  enableTrack()
  const { application: created } = await data('record_application', application)
  const recorded = await data('record_interview', {
    application_id: created.id, stage_type: 'phone_screen', scheduled_at: '2000-11-03',
    contacts: [{ name: 'Alex Doe', title: 'Recruiter' }],
  })
  expect(recorded.application.status).toBe('interviewing')
  expect(recorded.stage).toMatchObject({
    to_status: 'interviewing', stage_type: 'phone_screen', scheduled_at: '2000-11-03', outcome: 'pending', source: 'agent',
    contacts: [{ name: 'Alex Doe', title: 'Recruiter' }],
  })

  const { stage: updated } = await data('update_interview', { event_id: recorded.stage.id, outcome: 'advanced' })
  expect(updated.outcome).toBe('advanced')

  const offer = await data('record_interview', { application_id: created.id, kind: 'offered', stage_type: 'written' })
  expect(offer.application.status).toBe('offered')
  expect(offer.stage.outcome).toBeNull()

  const { application: paid } = await data('update_application', {
    id: created.id, salary_offered: 200000, bonus: 20000, currency: 'USD', country_override: 'US', city_override: 'Austin',
  })
  expect(paid).toMatchObject({ salary_offered: 200000, bonus: 20000, currency: 'USD', country_override: 'US', city_override: 'Austin' })

  const read = await data('get_application', { id: created.id })
  expect(read.application).toMatchObject({
    id: created.id, title: 'Staff Engineer', company: 'Acme', url: application.url, salary_offered: 200000, currency: 'USD',
  })
  expect(read.stages.map((stage: Json) => [stage.stage_type, stage.outcome])).toEqual([['phone_screen', 'advanced'], ['written', null]])
  expect(read.stages[0].contacts).toEqual([{ name: 'Alex Doe', title: 'Recruiter' }])

  const { deleted } = await data('delete_interview', { event_id: offer.stage.id })
  expect(deleted.id).toBe(offer.stage.id)
  expect((await data('get_application', { id: created.id })).stages).toHaveLength(1)
  expect((await data('get_application', { id: created.id })).application.status).toBe('interviewing')
})

test('list_follow_ups_due, record_follow_up and set_follow_up_wait list, record and tune follow-ups', async () => {
  expect(await data('list_follow_ups_due')).toEqual({ wait_business_days: 3, items: [] })
  enableTrack()
  const { application: created } = await data('record_application', application)
  const anHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { stage } = await data('record_interview', { application_id: created.id, stage_type: 'technical', scheduled_at: anHourAgo })
  const due = await data('list_follow_ups_due')
  expect(due.items).toEqual([expect.objectContaining({
    kind: 'thank_you', application_id: created.id, round_id: stage.id, company: 'Acme', title: 'Staff Engineer',
    stage_type: 'technical', round_at: anHourAgo, follow_ups_sent: 0, suggest_ghosted: false,
  })])

  const before = await data('get_application', { id: created.id })
  let statusEventId = 0
  inspect((db) => { statusEventId = listEvents(db, created.id)[0]!.id })
  for (const roundId of [statusEventId, 9999]) {
    const bad = await call('record_follow_up', { round_id: roundId, kind: 'thank_you_sent' })
    expect(bad.isError).toBe(true)
    expect(bad.content[0]?.text).toBe(`event ${roundId} is not an interview round`)
  }
  expect((await call('record_follow_up', { round_id: stage.id, kind: 'nudge' })).isError).toBe(true)

  const { event } = await data('record_follow_up', { round_id: stage.id, kind: 'thank_you_sent', note: 'sent by email' })
  expect(event).toMatchObject({ kind: 'thank_you_sent', round_id: stage.id, to_status: 'interviewing', note: 'sent by email' })
  expect((await data('list_follow_ups_due')).items).toEqual([])
  const after = await data('get_application', { id: created.id })
  expect(after.application.status).toBe(before.application.status)
  expect(after.stages).toEqual(before.stages)
  expect(after.stages).toHaveLength(1)

  expect(await data('set_follow_up_wait', { business_days: 5 })).toEqual({ wait_business_days: 5 })
  expect((await data('list_follow_ups_due')).wait_business_days).toBe(5)
  for (const businessDays of [0, 31, 2.5]) {
    expect((await call('set_follow_up_wait', { business_days: businessDays })).isError).toBe(true)
  }
  expect((await data('list_follow_ups_due')).wait_business_days).toBe(5)
  const { tools } = await client.listTools()
  expect(tools.find((tool) => tool.name === 'list_follow_ups_due')?.annotations?.readOnlyHint).toBe(true)
})

test('record_interview leaves applied_at null on saved and pending applications unless given', async () => {
  enableTrack()
  const posting = { title: 'Software Engineer', company: 'Example Co' }
  const { application: saved } = await data('record_application', {
    ...posting, url: 'https://example.com/jobs/saved', status: 'saved',
  })
  const { application: pending } = await data('record_application', {
    ...posting, url: 'https://example.com/jobs/pending', status: 'pending', pending_reason: 'Answer the form question.',
    pending_blocker: 'answer', pending_key: 'form_question',
  })
  for (const app of [saved, pending]) {
    const recorded = await data('record_interview', { application_id: app.id, stage_type: 'phone_screen' })
    expect(recorded.application).toMatchObject({ status: 'interviewing', applied_at: null })
    expect((await data('get_application', { id: app.id })).application.applied_at).toBeNull()
  }

  const { application: dated } = await data('record_application', {
    ...posting, url: 'https://example.com/jobs/dated', status: 'saved',
  })
  const bad = await call('record_interview', { application_id: dated.id, stage_type: 'phone_screen', applied_at: 'yesterday' })
  expect(bad.isError).toBe(true)
  expect(bad.content[0]?.text).toContain('applied_at must be an ISO date')
  expect((await data('get_application', { id: dated.id })).application).toMatchObject({ status: 'saved', applied_at: null })
  const given = await data('record_interview', { application_id: dated.id, stage_type: 'phone_screen', applied_at: '2026-01-15' })
  expect(given.application).toMatchObject({ status: 'interviewing', applied_at: '2026-01-15' })
  const again = await data('record_interview', { application_id: dated.id, stage_type: 'technical', applied_at: '2026-02-01' })
  expect(again.application.applied_at).toBe('2026-01-15')
  expect((await data('get_application', { id: dated.id })).application.applied_at).toBe('2026-01-15')
})

test('interview tools reject mismatched stages, bad values and non-stage events', async () => {
  enableTrack()
  const { application: created } = await data('record_application', application)
  const mismatched = await call('record_interview', { application_id: created.id, kind: 'offered', stage_type: 'technical' })
  expect(mismatched.isError).toBe(true)
  expect(mismatched.content[0]?.text).toContain('stage_type technical is not valid for offered')
  const badDate = await call('record_interview', { application_id: created.id, stage_type: 'technical', scheduled_at: 'soon' })
  expect(badDate.isError).toBe(true)
  const badContact = await call('record_interview', { application_id: created.id, stage_type: 'technical', contacts: [{ name: '' }] })
  expect(badContact.isError).toBe(true)
  const badPay = await call('update_application', { id: created.id, salary_min: -5 })
  expect(badPay.isError).toBe(true)
  const badCurrency = await call('update_application', { id: created.id, currency: 'dollars' })
  expect(badCurrency.isError).toBe(true)
  expect(badCurrency.content[0]?.text).toContain('currency: must be a 3-letter currency code')
  const { application: noNote } = await data('update_application', { id: created.id, note: 'x', rsu: 0 })
  expect(noNote).toMatchObject({ note: null, rsu: 0 })

  let firstEvent = 0
  inspect((db) => { firstEvent = listEvents(db, created.id)[0]!.id })
  const refused = await call('delete_interview', { event_id: firstEvent })
  expect(refused.isError).toBe(true)
  expect(refused.content[0]?.text).toBe(`event ${firstEvent} is not an interview or offer stage`)
  expect((await data('get_application', { id: created.id })).posting_description).toBeNull()
  const missing = await call('get_application', { id: 9999 })
  expect(missing.isError).toBe(true)
  expect(missing.content[0]?.text).toBe('application 9999 not found')
})

test('match_score and the salary asked are stored by record_application, set by update_application and returned by every read', async () => {
  enableTrack()
  const asked = { match_score: 82, salary_asked: 150000, salary_asked_currency: 'USD' }
  const { application: created } = await data('record_application', { ...application, ...asked })
  expect(created).toMatchObject(asked)
  inspect((db) => {
    expect(db.prepare('SELECT match_score, salary_asked, salary_asked_currency FROM applications WHERE id = ?').get(created.id))
      .toEqual(asked)
  })
  const listed = (await data('list_applications')).applications.find((row: Json) => row.id === created.id)
  expect(listed).toMatchObject(asked)
  expect((await data('find_application', { url: application.url })).application).toMatchObject(asked)
  expect((await data('find_application', { company: 'Acme' })).application).toMatchObject(asked)
  expect((await data('get_application', { id: created.id })).application).toMatchObject(asked)

  const { application: updated } = await data('update_application', { id: created.id, match_score: 0, salary_asked: null })
  expect(updated).toMatchObject({ match_score: 0, salary_asked: null, salary_asked_currency: 'USD' })
  const { application: full } = await data('update_application', { id: created.id, match_score: 100 })
  expect(full.match_score).toBe(100)
  expect((await data('list_applications')).applications[0]).toMatchObject({ match_score: 100, salary_asked: null })
})

test('an application without a match_score or salary asked returns them as null', async () => {
  enableTrack()
  const { application: created } = await data('record_application', application)
  expect(created).toMatchObject({ match_score: null, salary_asked: null, salary_asked_currency: null })
  expect((await data('list_applications')).applications[0]).toMatchObject({ match_score: null, salary_asked: null, salary_asked_currency: null })
})

test('a match_score outside 0 to 100, a negative salary asked or a bad currency is refused and nothing changes', async () => {
  enableTrack()
  for (const bad of [{ match_score: 101 }, { match_score: -1 }, { match_score: 50.5 }, { salary_asked: -1 }]) {
    const refused = await call('record_application', { ...application, ...bad })
    expect(refused.isError).toBe(true)
  }
  expect((await data('list_applications')).applications).toEqual([])
  const { application: created } = await data('record_application', { ...application, match_score: 40 })
  for (const bad of [{ match_score: 101 }, { match_score: -1 }, { salary_asked: -1 }]) {
    expect((await call('update_application', { id: created.id, ...bad })).isError).toBe(true)
  }
  const badCurrency = await call('update_application', { id: created.id, salary_asked_currency: 'usd' })
  expect(badCurrency.isError).toBe(true)
  expect(badCurrency.content[0]?.text).toContain('salary_asked_currency: must be a 3-letter uppercase currency code')
  expect((await data('get_application', { id: created.id })).application).toMatchObject({ match_score: 40, salary_asked_currency: null })
})

test('poor_fit_reason is stored by record_application, set and cleared by update_application and returned by every read', async () => {
  enableTrack()
  const poorFit = { match_score: 20, poor_fit_reason: 'Asks for clinical trial design; no accepted fact covers it.' }
  const { application: created } = await data('record_application', { ...application, ...poorFit })
  expect(created).toMatchObject(poorFit)
  inspect((db) => {
    expect(db.prepare('SELECT match_score, poor_fit_reason FROM applications WHERE id = ?').get(created.id)).toEqual(poorFit)
  })
  expect((await data('list_applications')).applications[0]).toMatchObject(poorFit)
  expect((await data('find_application', { url: application.url })).application).toMatchObject(poorFit)
  expect((await data('get_application', { id: created.id })).application).toMatchObject(poorFit)

  const blank = await call('update_application', { id: created.id, poor_fit_reason: '  ' })
  expect(blank.isError).toBe(true)
  expect(blank.content[0]?.text).toContain('poor_fit_reason: must not be empty')
  const { application: cleared } = await data('update_application', { id: created.id, poor_fit_reason: null })
  expect(cleared).toMatchObject({ match_score: 20, poor_fit_reason: null })
})

test('get_application returns the posting description, list_applications does not', async () => {
  enableTrack()
  const description = '<p>Build data pipelines at Acme.</p>'
  inspect((db) => { upsertPosting(db, { source: 'manual', ...application, description }) })
  const { application: created } = await data('record_application', application)
  expect((await data('get_application', { id: created.id })).posting_description).toBe(description)
  const { applications } = await data('list_applications')
  expect(applications[0]).not.toHaveProperty('posting_description')
  expect(applications[0]).not.toHaveProperty('description')
})

const fact = {
  slug: 'pm-001', company: 'Acme', role: 'Data Engineer', project: 'Pipeline Migration', category: 'action',
  action: 'Migrated 14 nightly batch jobs to a workflow orchestrator.', metrics: '14 jobs', skills: ['data_migration'],
  tools: ['airflow'], basis: 'stated',
}
const inferredFact = {
  slug: 'pm-002', company: 'Acme', role: 'Data Engineer', project: 'Pipeline Migration', category: 'methodology',
  action: 'Ran migrated jobs alongside cron before cutting over.', basis: 'inferred', confidence: 'medium',
  rationale: 'Parallel runs are the usual way to retire cron jobs safely.', sort_order: 20,
}

test('profile fact tools are registered, with list read-only and delete destructive', async () => {
  const { tools } = await client.listTools()
  const names = tools.map((tool) => tool.name)
  for (const name of ['list_profile_facts', 'save_profile_facts', 'update_profile_fact', 'delete_profile_fact']) {
    expect(names).toContain(name)
  }
  expect(tools.find((tool) => tool.name === 'list_profile_facts')?.annotations?.readOnlyHint).toBe(true)
  expect(tools.find((tool) => tool.name === 'delete_profile_fact')?.annotations?.destructiveHint).toBe(true)
})

test('profile fact writers are refused while cv is off', async () => {
  const writers: [string, Record<string, unknown>][] = [
    ['save_profile_facts', { facts: [fact] }],
    ['update_profile_fact', { id: 1, status: 'accepted' }],
    ['delete_profile_fact', { id: 1 }],
  ]
  for (const [name, args] of writers) {
    const refused = await call(name, args)
    expect(refused.isError).toBe(true)
    expect(refused.content[0]?.text).toBe(CV_DISABLED)
  }
  inspect((db) => expect(db.prepare('SELECT COUNT(*) AS n FROM profile_facts').get()).toEqual({ n: 0 }))
})

const draft = { project: 'Pipeline Migration', category: 'action', action: 'Migrated 14 nightly jobs.', basis: 'stated' }
const draftRole = { company: 'Acme', title: 'Data Engineer' }

test('save_fact_drafts and list_fact_drafts are refused while cv is off and write nothing', async () => {
  for (const [name, args] of [['save_fact_drafts', { role: draftRole, drafts: [draft] }], ['list_fact_drafts', {}]] as const) {
    const refused = await call(name, args)
    expect(refused.isError).toBe(true)
    expect(refused.content[0]?.text).toBe(CV_DISABLED)
  }
  inspect((db) => expect(db.prepare('SELECT COUNT(*) AS n FROM fact_draft_sets').get()).toEqual({ n: 0 }))
})

test('save_fact_drafts opens a set as dashboard when the server runs with JOBDUCK_RUN_SOURCE=dashboard', async () => {
  enableCv()
  await client.close()
  await jobduck.close()
  await connect({ JOBDUCK_RUN_SOURCE: 'dashboard' })
  const opened = await data('save_fact_drafts', { role: draftRole, drafts: [draft] })
  expect(opened.set).toMatchObject({ source: 'dashboard' })
})

test('save_fact_drafts opens a set as agent, appends or replaces into it by set_id, and list_fact_drafts shows it', async () => {
  enableCv()
  const opened = await data('save_fact_drafts', { role: draftRole, target: 'expand:3', note: 'reliability', drafts: [draft] })
  expect(opened.set_id).toBe(opened.set.id)
  expect(opened.set).toMatchObject({ company: 'Acme', title: 'Data Engineer', target: 'expand:3', note: 'reliability', status: 'open', source: 'agent' })
  const appended = await data('save_fact_drafts', {
    set_id: opened.set_id, role: { company: 'acme', title: 'data engineer' },
    drafts: [{ ...draft, action: 'Second.', category: 'methodology', basis: 'inferred', confidence: 'high', rationale: 'Needed a baseline.' }],
  })
  expect(appended.set.drafts.map((item: Json) => [item.action, item.sort_order])).toEqual([['Migrated 14 nightly jobs.', 0], ['Second.', 1]])
  const replaced = await data('save_fact_drafts', { set_id: opened.set_id, role: draftRole, mode: 'replace', drafts: [{ ...draft, action: 'Only.' }] })
  expect(replaced.set.drafts.map((item: Json) => item.action)).toEqual(['Only.'])
  const listed = await data('list_fact_drafts', { status: 'open' })
  expect(listed.sets.map((set: Json) => set.id)).toEqual([opened.set_id])
  expect((await data('list_fact_drafts', { status: 'saved' })).sets).toEqual([])
})

test('save_fact_drafts refuses another role, an unknown set, a bad target or an invalid draft, and opens no set', async () => {
  enableCv()
  const { set_id: setId } = await data('save_fact_drafts', { role: draftRole, drafts: [draft] })
  const wrongRole = await call('save_fact_drafts', { set_id: setId, role: { company: 'Beta', title: 'Data Engineer' }, drafts: [draft] })
  expect(wrongRole.isError).toBe(true)
  expect(wrongRole.content[0]?.text).toContain('is for Data Engineer at Acme')
  expect((await call('save_fact_drafts', { set_id: 999, role: draftRole, drafts: [draft] })).content[0]?.text).toContain('draft set 999 not found')
  expect((await call('save_fact_drafts', { role: draftRole, target: 'expand:0', drafts: [draft] })).isError).toBe(true)
  const invalid = await call('save_fact_drafts', { role: draftRole, drafts: [draft, { ...draft, basis: 'inferred' }] })
  expect(invalid.isError).toBe(true)
  expect(invalid.content[0]?.text).toContain('drafts[1]')
  inspect((db) => expect(db.prepare('SELECT COUNT(*) AS n FROM fact_draft_sets').get()).toEqual({ n: 1 }))
})

test('request_profile_field returns a profile field\'s label and the reason, and refuses an unknown key', async () => {
  expect(await data('request_profile_field', { key: 'work_authorization', reason: 'The role asks for it.' }))
    .toEqual({ key: 'work_authorization', label: 'Work Authorization', reason: 'The role asks for it.' })
  const unknown = await call('request_profile_field', { key: 'favorite_color', reason: 'x' })
  expect(unknown.isError).toBe(true)
  expect(unknown.content[0]?.text).toContain('favorite_color is not a profile field')
  expect((await call('request_profile_field', { key: 'work_authorization', reason: ' ' })).isError).toBe(true)
  const { tools } = await client.listTools()
  expect(tools.find((tool) => tool.name === 'request_profile_field')?.annotations?.readOnlyHint).toBe(true)
})

test('save_profile_facts, list_profile_facts, update_profile_fact and delete_profile_fact round-trip', async () => {
  enableCv()
  const saved = await data('save_profile_facts', { facts: [fact, inferredFact] })
  expect(saved).toMatchObject({ inserted: 2, updated: 0 })
  expect(saved.facts.map((f: Json) => f.status)).toEqual(['proposed', 'proposed'])

  const { facts } = await data('list_profile_facts', { company: 'acme' })
  expect(facts).toHaveLength(2)
  expect(facts[0]).toMatchObject({ ...fact, confidence: null, rationale: null, status: 'proposed' })
  expect(facts[1]).toMatchObject({ ...inferredFact, status: 'proposed' })

  const again = await data('save_profile_facts', { facts: [{ ...fact, outcome: 'Fewer failed runs.' }] })
  expect(again).toMatchObject({ inserted: 0, updated: 1 })
  expect(again.facts[0].id).toBe(facts[0].id)

  const { fact: accepted } = await data('update_profile_fact', { id: facts[0].id, status: 'accepted' })
  expect(accepted).toMatchObject({ status: 'accepted', outcome: 'Fewer failed runs.' })
  expect((await data('list_profile_facts', { status: 'accepted' })).facts.map((f: Json) => f.id)).toEqual([facts[0].id])
  expect((await data('list_profile_facts', { status: ['proposed', 'archived'] })).facts).toHaveLength(1)

  const { deleted } = await data('delete_profile_fact', { id: facts[1].id })
  expect(deleted.slug).toBe('pm-002')
  expect((await data('list_profile_facts')).facts).toHaveLength(1)
})

test('profile fact tools reject invalid facts and missing ids without writing', async () => {
  enableCv()
  const noConfidence = await call('save_profile_facts', { facts: [fact, { ...inferredFact, confidence: undefined }] })
  expect(noConfidence.isError).toBe(true)
  expect(noConfidence.content[0]?.text).toContain('facts[1]: confidence: inferred facts need a confidence')
  const badTag = await call('save_profile_facts', { facts: [{ ...fact, tools: ['Air Flow'] }] })
  expect(badTag.isError).toBe(true)
  expect(badTag.content[0]?.text).toContain('lowercase snake_case')
  const tooMany = await call('save_profile_facts', { facts: Array.from({ length: MAX_FACTS_PER_SAVE + 1 }, () => fact) })
  expect(tooMany.isError).toBe(true)
  expect((await data('list_profile_facts')).facts).toEqual([])
  const missing = await call('update_profile_fact', { id: 9999, status: 'archived' })
  expect(missing.isError).toBe(true)
  expect(missing.content[0]?.text).toBe('fact 9999 not found')
})

test('save_profile_facts refuses more than 20 skills or a tool over 60 characters and saves nothing', async () => {
  enableCv()
  const manySkills = await call('save_profile_facts', {
    facts: [inferredFact, { ...fact, skills: Array.from({ length: 21 }, (_, n) => `skill_${n}`) }],
  })
  expect(manySkills.isError).toBe(true)
  const longTool = await call('save_profile_facts', { facts: [{ ...fact, tools: ['a'.repeat(61)] }] })
  expect(longTool.isError).toBe(true)
  inspect((db) => expect(db.prepare('SELECT COUNT(*) AS n FROM profile_facts').get()).toEqual({ n: 0 }))
  const atLimit = await data('save_profile_facts', {
    facts: [{ ...fact, skills: Array.from({ length: 20 }, (_, n) => `skill_${n}`), tools: ['a'.repeat(60)] }],
  })
  expect(atLimit.inserted).toBe(1)
})

test('update_profile_fact names the slug when it is taken by another fact', async () => {
  enableCv()
  const { facts } = await data('save_profile_facts', { facts: [fact, inferredFact] })
  const taken = await call('update_profile_fact', { id: facts[1].id, slug: fact.slug })
  expect(taken.isError).toBe(true)
  expect(taken.content[0]?.text).toBe(`slug ${fact.slug} is already used by fact ${facts[0].id}`)
  expect((await data('list_profile_facts')).facts.map((f: Json) => f.slug)).toEqual(['pm-001', 'pm-002'])
})

test('get_mail_sort_window is gated on track and returns the window the next sort stores, with its Gmail after: seconds', async () => {
  const refused = await call('get_mail_sort_window')
  expect(refused.isError).toBe(true)
  expect(refused.content[0]?.text).toBe(TRACK_DISABLED)
  enableTrack()
  expect(await data('get_mail_sort_window')).toEqual({ searched_after: null, gmail_after: null })

  const store = migratedDb(box.home)
  const started = startMailSort(store, { source: 'dashboard', host: 'claude', now: new Date('2026-01-05T08:00:00.000Z') })
  if (!('started' in started)) throw new Error('expected a started sort')
  finishMailSort(store, started.started.id, {
    finishedAt: '2026-01-05T08:05:00.000Z', outcome: { outcome: 'sorted', ...sortCounts({ untouched: 1 }), more: false },
  })
  const window = mailSortWindow(store)
  store.close()
  expect(window).toBe('2026-01-05T07:00:00.000Z')
  expect(await data('get_mail_sort_window')).toEqual({ searched_after: window, gmail_after: gmailAfter(window!) })
})

test('check_mail_threads and record_mail_threads are gated on track', async () => {
  const thread = { thread_id: 't-1', latest_message_id: 'm-1' }
  const calls: [string, Record<string, unknown>][] = [
    ['check_mail_threads', { threads: [thread] }],
    ['record_mail_threads', { threads: [{ ...thread, result: 'untouched', reason: 'not_job_mail', body_read: true }] }],
  ]
  for (const [name, args] of calls) {
    const refused = await call(name, args)
    expect(refused.isError).toBe(true)
    expect(refused.content[0]?.text).toBe(TRACK_DISABLED)
  }
})

test('record_mail_threads records verdicts that check_mail_threads then skips until a new message arrives', async () => {
  enableTrack()
  setTrackMailAccount()
  const page = [
    { thread_id: 't-1', latest_message_id: 'm-1' },
    { thread_id: 't-2', latest_message_id: 'm-1' },
  ]
  expect(await data('check_mail_threads', { threads: page }))
    .toEqual({ to_read: page.map((thread) => ({ ...thread, previous_result: null })) })
  expect(await data('record_mail_threads', {
    account: MAIL_ACCOUNT,
    threads: [
      { ...page[0], result: 'rejections', body_read: true },
      { ...page[1], result: 'untouched', reason: 'body_not_read', body_read: false },
    ],
  })).toEqual({ recorded: 2 })
  const next = [page[0], { thread_id: 't-2', latest_message_id: 'm-2' }]
  expect(await data('check_mail_threads', { threads: next })).toEqual({ to_read: [{ ...next[1], previous_result: 'untouched' }] })
  inspect((db) => expect(db.prepare('SELECT sort_id FROM mail_threads').all()).toEqual([{ sort_id: null }, { sort_id: null }]))
})

test('record_mail_threads returns isError and records nothing for an invalid verdict', async () => {
  enableTrack()
  setTrackMailAccount()
  const thread = { thread_id: 't-1', latest_message_id: 'm-1' }
  const unread = await call('record_mail_threads', {
    account: MAIL_ACCOUNT, threads: [{ ...thread, result: 'applications', body_read: false }],
  })
  expect(unread.isError).toBe(true)
  expect(unread.content[0]?.text).toContain('needs body_read true')
  const unknownReason = await call('record_mail_threads', {
    threads: [{ ...thread, result: 'untouched', reason: 'looks_spammy', body_read: true }],
  })
  expect(unknownReason.isError).toBe(true)
  const missingSort = await call('record_mail_threads', {
    sort_id: 42, threads: [{ ...thread, result: 'untouched', reason: 'not_certain', body_read: true }],
  })
  expect(missingSort.isError).toBe(true)
  expect(missingSort.content[0]?.text).toBe('mail sort 42 not found')
  const tooMany = Array.from({ length: MAX_MAIL_THREADS + 1 }, (_, i) => ({ thread_id: `t-${i}`, latest_message_id: 'm' }))
  expect((await call('check_mail_threads', { threads: tooMany })).isError).toBe(true)
  inspect((db) => expect(db.prepare('SELECT COUNT(*) AS n FROM mail_threads').get()).toEqual({ n: 0 }))
})

test('record_mail_threads with a moved thread refuses and records nothing unless account matches [track] mail_account', async () => {
  enableTrack()
  const moved = [{ thread_id: 't-1', latest_message_id: 'm-1', result: 'applications', body_read: true }]
  const notSet = await call('record_mail_threads', { account: MAIL_ACCOUNT, threads: moved })
  expect(notSet.isError).toBe(true)
  expect(notSet.content[0]?.text).toBe('no mail account is set for the applications page ([track] mail_account): the user sets it '
    + 'in the dashboard Settings, Applications tab; nothing was recorded')
  setTrackMailAccount()
  const missing = await call('record_mail_threads', { threads: moved })
  expect(missing.isError).toBe(true)
  expect(missing.content[0]?.text).toContain('expected you@example.com, observed no account')
  const other = await call('record_mail_threads', { account: 'other@example.com', threads: moved })
  expect(other.isError).toBe(true)
  expect(other.content[0]?.text).toContain('expected you@example.com, observed "other@example.com"')
  inspect((db) => expect(db.prepare('SELECT COUNT(*) AS n FROM mail_threads').get()).toEqual({ n: 0 }))

  expect(await data('record_mail_threads', { account: ' You@Example.com ', threads: moved })).toEqual({ recorded: 1 })
  inspect((db) => expect(db.prepare('SELECT thread_id, account FROM mail_threads').all()).toEqual([{ thread_id: 't-1', account: 'you@example.com' }]))
})

test('record_mail_threads keeps interviews, assessments, offers and recruiters with their application, round and company', async () => {
  enableTrack()
  setTrackMailAccount()
  const ids = { app: 0, other: 0, round: 0 }
  inspect((db) => {
    const posting = (n: number) => upsertPosting(db, { source: 'manual', url: `https://jobs.example.com/${n}`, title: 'Engineer', company: 'Acme' })
    ids.app = createApplication(db, { postingId: posting(1).id, status: 'applied' }).id
    ids.other = createApplication(db, { postingId: posting(2).id, status: 'applied' }).id
    ids.round = addStage(db, ids.app, { kind: 'interviewing', stageType: 'phone_screen', scheduledAt: '2026-12-16' }).stage.id
  })
  const thread = (n: number, result: string, extra: Record<string, unknown> = {}) =>
    ({ thread_id: `t-${n}`, latest_message_id: 'm-1', result, body_read: true, ...extra })
  expect(await data('record_mail_threads', {
    account: MAIL_ACCOUNT,
    threads: [
      thread(1, 'interviews', { application_id: ids.app, event_id: ids.round }),
      thread(2, 'assessments', { application_id: ids.app }),
      thread(3, 'offers'),
      thread(4, 'recruiters', { company: 'Globex' }),
    ],
  })).toEqual({ recorded: 4 })
  inspect((db) => expect(db.prepare('SELECT thread_id, result, application_id, event_id, company FROM mail_threads ORDER BY thread_id').all())
    .toEqual([
      { thread_id: 't-1', result: 'interviews', application_id: ids.app, event_id: ids.round, company: null },
      { thread_id: 't-2', result: 'assessments', application_id: ids.app, event_id: null, company: null },
      { thread_id: 't-3', result: 'offers', application_id: null, event_id: null, company: null },
      { thread_id: 't-4', result: 'recruiters', application_id: null, event_id: null, company: 'Globex' },
    ]))

  const refusals: [Record<string, unknown>, string][] = [
    [thread(5, 'applications', { application_id: ids.app }), 'only for interviews, assessments, offers, recruiters, not applications'],
    [thread(5, 'rejections', { company: 'Acme' }), 'not rejections'],
    [{ ...thread(5, 'untouched', { event_id: ids.round }), reason: 'not_certain' }, 'not untouched'],
    [thread(5, 'interviews', { application_id: 9999 }), 'application 9999 not found'],
    [thread(5, 'interviews', { application_id: ids.app, event_id: 9999 }), 'event 9999 not found'],
    [thread(5, 'interviews', { application_id: ids.other, event_id: ids.round }), `event ${ids.round} does not belong to application ${ids.other}`],
    [thread(5, 'interviews', { event_id: ids.round }), 'event_id needs the application_id'],
  ]
  for (const [row, message] of refusals) {
    const refused = await call('record_mail_threads', { account: MAIL_ACCOUNT, threads: [thread(6, 'offers'), row] })
    expect(refused.isError).toBe(true)
    expect(refused.content[0]?.text).toContain(message)
  }
  inspect((db) => expect(db.prepare("SELECT COUNT(*) AS n FROM mail_threads WHERE thread_id IN ('t-5', 't-6')").get()).toEqual({ n: 0 }))
})

test('record_mail_threads with only untouched threads needs no account', async () => {
  enableTrack()
  const untouched = [{ thread_id: 't-1', latest_message_id: 'm-1', result: 'untouched', reason: 'not_job_mail', body_read: true }]
  expect(await data('record_mail_threads', { threads: untouched })).toEqual({ recorded: 1 })
  inspect((db) => expect(db.prepare('SELECT account FROM mail_threads').all()).toEqual([{ account: null }]))
})

test('check_mail_evidence is gated on track and checks the quote against the body only', async () => {
  const body = `Thank you for applying to Acme.\nWe${String.fromCharCode(0x2019)}ve decided not to progress your application.`
  const refused = await call('check_mail_evidence', { body, evidence: "We've decided not to progress your application." })
  expect(refused.isError).toBe(true)
  expect(refused.content[0]?.text).toBe(TRACK_DISABLED)
  enableTrack()
  expect(await data('check_mail_evidence', { body, evidence: "We've decided not to progress your application." })).toEqual({ found: true })
  expect(await data('check_mail_evidence', { body, evidence: 'Update from Acme about your role' })).toEqual({ found: false })
  expect(await data('check_mail_evidence', { body, evidence: 'Thank you' })).toEqual({ found: false })
})
