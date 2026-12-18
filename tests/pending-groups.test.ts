import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { type Json, type Sandbox, migratedDb, sandbox } from './helpers'
import { toolCaller, type ToolCaller } from './fixtures/mcp'
import { type Db, openDb } from '../src/engine/db/client'
import {
  createApplication, getApplication, listEvents, PENDING_BLOCKER_ONLY_PENDING, PENDING_BLOCKER_REQUIRED, PENDING_KEY_REQUIRED,
  setStatus,
} from '../src/engine/db/applications'
import { addStage } from '../src/engine/db/interviews'
import { loadMigrations, migrate } from '../src/engine/db/migrate'
import { upsertPosting } from '../src/engine/db/postings'
import { dbPath } from '../src/engine/common/paths'
import {
  ANSWER_KEY_ALIASES, CHECK_SUBMISSION, NOT_SUBMITTED_REASON, PENDING_BLOCKER_CODES, PENDING_BLOCKERS, RULE_ANSWERED_KEYS,
} from '../src/engine/applications/pending-reasons'
import {
  PENDING_GROUP_COMPANIES_MAX, pendingGroups, RESOLVE_PENDING_ANSWER_KEY, RESOLVE_PENDING_TARGET, resolvePending,
} from '../src/engine/applications/pending'
import { createServer, type JobduckServer } from '../src/mcp/server'
import { ApplyManifest } from '../src/engine/settings/settings'
import { TRACK_DISABLED } from '../src/mcp/tools'
import { type Dashboard, startDashboard } from '../src/dashboard/server'

const NOW = '2026-01-02T03:04:05.000Z'
const NO_STORES = { profile: {}, settings: {} }

let box: Sandbox
beforeEach(() => { box = sandbox() })
afterEach(() => box.cleanup())

let postingCount = 0
function seedPending(db: Db, company: string, reason: string, blocker?: string, key?: string): number {
  postingCount += 1
  const posting = upsertPosting(db, {
    source: 'manual', url: `https://jobs.example.com/${postingCount}`, title: `Engineer ${postingCount}`, company,
  })
  return createApplication(db, {
    postingId: posting.id, status: 'pending', pendingReason: reason, pendingBlocker: blocker, pendingKey: key,
  }).id
}

describe('migration 030', () => {
  function storeAt029(): Db {
    const db = openDb(':memory:')
    migrate(db, loadMigrations().filter((m) => m.version <= 29))
    for (const id of [1, 2, 3]) {
      db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
        VALUES (?, 'manual', ?, ?, 'Engineer', 'Acme', ?, ?)`).run(id, `https://acme.example.com/${id}`, `acme.example.com/${id}`, NOW, NOW)
    }
    const insert = db.prepare(`INSERT INTO applications (id, posting_id, status, pending_reason, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)`)
    insert.run(1, 1, 'pending', CHECK_SUBMISSION, NOW, NOW)
    insert.run(2, 2, 'pending', 'Solve the CAPTCHA on the Acme form.', NOW, NOW)
    insert.run(3, 3, 'applied', null, NOW, NOW)
    return db
  }

  test('backfills check_submission and other on pending rows and leaves the rest without a blocker', () => {
    const db = storeAt029()
    expect(migrate(db)).toEqual([30, 31, 32, 33, 34])
    const rows = db.prepare('SELECT id, status, pending_reason, pending_blocker, pending_key FROM applications ORDER BY id').all()
    expect(rows).toEqual([
      { id: 1, status: 'pending', pending_reason: CHECK_SUBMISSION, pending_blocker: 'check_submission', pending_key: null },
      { id: 2, status: 'pending', pending_reason: 'Solve the CAPTCHA on the Acme form.', pending_blocker: 'other', pending_key: null },
      { id: 3, status: 'applied', pending_reason: null, pending_blocker: null, pending_key: null },
    ])
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    db.close()
  })

  test('the CHECK keeps the vocabulary, a blocker on every pending row and none on any other', () => {
    const db = storeAt029()
    migrate(db)
    const set = (blocker: string | null, key: string | null, id = 2) =>
      db.prepare('UPDATE applications SET pending_blocker = ?, pending_key = ? WHERE id = ?').run(blocker, key, id)
    for (const code of PENDING_BLOCKER_CODES) set(code, code === 'answer' ? 'gpa' : null)
    expect(() => set('unknown', null)).toThrow(/CHECK/)
    expect(() => set(null, null)).toThrow(/CHECK/)
    expect(() => set('answer', null)).toThrow(/CHECK/)
    expect(() => set('other', '  ')).toThrow(/CHECK/)
    expect(() => set('other', null, 3)).toThrow(/CHECK/)
    expect(() => set(null, 'gpa', 3)).toThrow(/CHECK/)
    db.close()
  })
})

describe('the engine', () => {
  let db: Db
  beforeEach(() => { db = migratedDb(box.home) })
  afterEach(() => db.close())

  test('a pending status stores its blocker and key, defaults one from the reason, and any later status clears both', () => {
    const answer = seedPending(db, 'Acme', 'What is your GPA?', 'answer', 'gpa')
    expect(getApplication(db, answer)).toMatchObject({ pending_blocker: 'answer', pending_key: 'gpa' })
    expect(getApplication(db, seedPending(db, 'Beta', CHECK_SUBMISSION))).toMatchObject({ pending_blocker: 'check_submission' })
    expect(getApplication(db, seedPending(db, 'Gamma', 'Upload the transcript.'))).toMatchObject({ pending_blocker: 'other' })
    const reworded = setStatus(db, answer, 'pending', { pendingReason: 'What is your GPA, out of 4?' })
    expect(reworded).toMatchObject({ pending_blocker: 'answer', pending_key: 'gpa' })
    expect(setStatus(db, answer, 'pending', { pendingReason: NOT_SUBMITTED_REASON })).toMatchObject({ pending_blocker: 'ready', pending_key: null })
    expect(setStatus(db, answer, 'applied')).toMatchObject({ status: 'applied', pending_reason: null, pending_blocker: null, pending_key: null })

    expect(() => seedPending(db, 'Delta', 'Answer it.', 'answer')).toThrow(PENDING_KEY_REQUIRED)
    expect(() => seedPending(db, 'Delta', 'Answer it.', 'nonsense')).toThrow()
    const saved = createApplication(db, { postingId: upsertPosting(db, { source: 'manual', url: 'https://jobs.example.com/s', title: 'T', company: 'S' }).id })
    expect(() => setStatus(db, saved.id, 'applied', { pendingBlocker: 'other' })).toThrow(PENDING_BLOCKER_ONLY_PENDING)

    const interviewing = seedPending(db, 'Epsilon', 'Verify your email.', 'verification')
    addStage(db, interviewing, { kind: 'interviewing', stageType: 'phone_screen' })
    expect(getApplication(db, interviewing)).toMatchObject({ status: 'interviewing', pending_blocker: null, pending_key: null })
  })

  test('pendingGroups groups by blocker and key, largest first, with ids, up to ten companies, actions and answered', () => {
    const gpa = Array.from({ length: 12 }, (_, n) => seedPending(db, `Company ${n}`, 'What is your GPA?', 'answer', 'gpa'))
    const captcha = [seedPending(db, 'Acme', 'Solve the CAPTCHA.', 'verification'), seedPending(db, 'Beta', 'Enter the code.', 'verification')]
    const phone = seedPending(db, 'Gamma', 'What is your phone number?', 'answer', 'phone')
    const heard = seedPending(db, 'Delta', 'How did you hear about us?', 'answer', 'apply.answers.heard_about_us')
    const closed = seedPending(db, 'Zeta', 'The posting is gone.', 'posting_closed')
    db.prepare("UPDATE applications SET deleted_at = ? WHERE id = ?").run(NOW, closed)

    const groups = pendingGroups(db, { profile: { phone: '555-0100' }, settings: { apply: { answers: { heard_about_us: 'A friend' } } } })
    expect(groups.map((group) => [group.blocker, group.key, group.count])).toEqual([
      ['answer', 'gpa', 12], ['verification', null, 2], ['answer', 'apply.answers.heard_about_us', 1], ['answer', 'phone', 1],
    ])
    const [gpaGroup, captchaGroup, heardGroup, phoneGroup] = groups
    expect(gpaGroup).toMatchObject({
      label: PENDING_BLOCKERS.answer.label, sample_pending_reason: 'What is your GPA?', actions: PENDING_BLOCKERS.answer.actions,
      answered: false,
    })
    expect([...gpaGroup!.ids].sort((a, b) => a - b)).toEqual(gpa)
    expect(gpaGroup!.companies).toHaveLength(PENDING_GROUP_COMPANIES_MAX)
    expect(gpaGroup!.companies[0]).toMatch(/^Company \d+ — Engineer \d+$/)
    expect([...captchaGroup!.ids].sort((a, b) => a - b)).toEqual(captcha)
    expect(captchaGroup!.answered).toBeUndefined()
    expect(heardGroup).toMatchObject({ ids: [heard], answered: true })
    expect(phoneGroup).toMatchObject({ ids: [phone], answered: true, companies: [`Gamma — Engineer ${postingCount - 2}`] })
    expect(pendingGroups(db, NO_STORES).find((group) => group.key === 'phone')?.answered).toBe(false)
  })

  test('an alias key is answered when the setting it stands for is set, and a rule-derived key always is', () => {
    seedPending(db, 'Acme', 'Do you need accommodations?', 'answer', 'accommodations')
    seedPending(db, 'Beta', 'Do you know anyone here?', 'answer', 'knows_employee')
    for (const key of RULE_ANSWERED_KEYS) seedPending(db, 'Gamma', 'Derived by a rule.', 'answer', key)
    const answered = (stores: typeof NO_STORES) =>
      Object.fromEntries(pendingGroups(db, stores).map((group) => [group.key, group.answered]))

    const bare = answered(NO_STORES)
    expect(bare).toMatchObject({ accommodations: false, knows_employee: false })
    for (const key of RULE_ANSWERED_KEYS) expect(bare[key]).toBe(true)

    const set = answered({ profile: {}, settings: { apply: { interview_accommodations: 'No', knows_employee: '  ' } } })
    expect(set).toMatchObject({ accommodations: true, knows_employee: false })
    expect(answered({ profile: {}, settings: { apply: { knows_employee: 'No' } } })).toMatchObject({ knows_employee: true })
    expect(Object.keys(ANSWER_KEY_ALIASES).sort()).toEqual(['accommodations', 'knows_employee'])
  })

  test('a consent hold is answered only when that consent is true', () => {
    seedPending(db, 'Acme', 'Accept marketing emails?', 'answer', 'apply.consents.marketing_opt_in')
    seedPending(db, 'Beta', 'Accept arbitration?', 'answer', 'apply.consents.arbitration')
    seedPending(db, 'Gamma', 'Consent to a background check?', 'answer', 'apply.consents.background_check')
    const answered = (stores: typeof NO_STORES) =>
      Object.fromEntries(pendingGroups(db, stores).map((group) => [group.key, group.answered]))

    expect(answered({ profile: {}, settings: { apply: { consents: { marketing_opt_in: false, arbitration: true } } } })).toEqual({
      'apply.consents.marketing_opt_in': false, 'apply.consents.arbitration': true, 'apply.consents.background_check': false,
    })
  })

  test('an apply key outside the aliases is not answered by a settings default', () => {
    seedPending(db, 'Acme', 'What is your gender?', 'answer', 'apply.self_id.gender')
    seedPending(db, 'Beta', 'Attach a cover letter?', 'answer', 'apply.cover_letter')
    const groups = pendingGroups(db, { profile: {}, settings: { apply: ApplyManifest.parse({}) } })
    expect(Object.fromEntries(groups.map((group) => [group.key, group.answered]))).toEqual({
      'apply.self_id.gender': false, 'apply.cover_letter': false,
    })
  })

  test('resolvePending closes, readies or marks applied a group or ids, touching only pending applications', () => {
    const verify = [seedPending(db, 'Acme', 'Solve the CAPTCHA.', 'verification'), seedPending(db, 'Beta', 'Enter the code.', 'verification')]
    const gpa = seedPending(db, 'Gamma', 'What is your GPA?', 'answer', 'gpa')
    const street = seedPending(db, 'Delta', 'Street address?', 'answer', 'street_address')
    const gone = seedPending(db, 'Epsilon', 'The posting is gone.', 'posting_closed')
    const applied = setStatus(db, seedPending(db, 'Zeta', 'Review it.', 'review'), 'applied').id

    expect(resolvePending(db, { blocker: 'verification', action: 'close' })).toEqual({ changed: 2, ids: verify, skipped: [] })
    for (const id of verify) {
      expect(getApplication(db, id)).toMatchObject({ status: 'deny_by_candidate', pending_blocker: null, closed_by: 'agent' })
      expect(listEvents(db, id).at(-1)).toMatchObject({
        from_status: 'pending', to_status: 'deny_by_candidate', note: 'Closed from pending: Verification Needed',
      })
    }

    expect(resolvePending(db, { blocker: 'answer', key: 'gpa', action: 'ready', source: 'dashboard' })).toEqual({ changed: 1, ids: [gpa], skipped: [] })
    expect(getApplication(db, gpa)).toMatchObject({
      status: 'pending', pending_blocker: 'ready', pending_key: null, pending_reason: 'What is your GPA?',
    })
    expect(listEvents(db, gpa).at(-1)).toMatchObject({ to_status: 'pending', source: 'dashboard' })

    expect(resolvePending(db, { ids: [street, applied, 9999], action: 'applied_myself', note: 'Sent it by email.' }))
      .toEqual({ changed: 1, ids: [street], skipped: [applied, 9999] })
    expect(getApplication(db, street)).toMatchObject({ status: 'applied', pending_blocker: null })
    expect(listEvents(db, street).at(-1)).toMatchObject({ to_status: 'applied', source: 'user', note: 'Sent it by email.' })
    expect(getApplication(db, applied)?.status).toBe('applied')

    expect(() => resolvePending(db, { ids: [gone, gpa], action: 'ready' })).toThrow(/does not apply/)
    expect(getApplication(db, gone)).toMatchObject({ status: 'pending', pending_blocker: 'posting_closed' })
    expect(getApplication(db, gpa)).toMatchObject({ status: 'pending', pending_blocker: 'ready' })
    expect(() => resolvePending(db, { blocker: 'answer', action: 'close' })).toThrow(RESOLVE_PENDING_ANSWER_KEY)
    expect(() => resolvePending(db, { action: 'close' })).toThrow(RESOLVE_PENDING_TARGET)
    expect(() => resolvePending(db, { ids: [gone], blocker: 'posting_closed', action: 'close' })).toThrow(RESOLVE_PENDING_TARGET)
    expect(resolvePending(db, { blocker: 'posting_closed', action: 'close', note: 'Gone.' })).toEqual({ changed: 1, ids: [gone], skipped: [] })
  })
})

describe('the MCP tools', () => {
  let jobduck: JobduckServer
  let client: Client
  let tools: ToolCaller
  let db: Db
  const settings = () => join(box.home, 'settings.toml')

  beforeEach(async () => {
    jobduck = createServer({
      home: box.home,
      fetch: async (input) => { throw new Error(`unexpected fetch ${input}`) },
      lookup: async (hostname) => { throw new Error(`lookup refused for ${hostname}`) },
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'jobduck-test', version: '0.0.0' })
    await Promise.all([jobduck.server.connect(serverTransport), client.connect(clientTransport)])
    writeFileSync(settings(), readFileSync(settings(), 'utf8')
      .replace('track = false', 'track = true')
      .replace('[apply.answers]\n', '[apply.answers]\nheard_about_us = "A friend"\n'))
    tools = toolCaller(() => client)
    db = openDb(dbPath(box.home))
  })

  afterEach(async () => {
    db.close()
    await client.close()
    await jobduck.close()
  })

  test('update_status needs a blocker with pending, and a key with answer', async () => {
    const id = seedPending(db, 'Acme', 'Solve the CAPTCHA.', 'verification')
    const missing = await tools.call('update_status', { id, status: 'pending', pending_reason: 'Solve it.' })
    expect(missing.isError).toBe(true)
    expect(missing.content[0]?.text).toContain(PENDING_BLOCKER_REQUIRED)
    const noKey = await tools.call('update_status', { id, status: 'pending', pending_reason: 'GPA?', pending_blocker: 'answer' })
    expect(noKey.isError).toBe(true)
    expect(noKey.content[0]?.text).toContain(PENDING_KEY_REQUIRED)
    const unknown = await tools.call('update_status', { id, status: 'pending', pending_reason: 'GPA?', pending_blocker: 'lost' })
    expect(unknown.isError).toBe(true)
    const keyed = await tools.data('update_status', {
      id, status: 'pending', pending_reason: 'What is your GPA?', pending_blocker: 'answer', pending_key: 'gpa',
    })
    expect(keyed.application).toMatchObject({ pending_blocker: 'answer', pending_key: 'gpa' })
  })

  test('list_applications carries the blocker and key, and adds pending_groups only when listing pending', async () => {
    const gpa = [seedPending(db, 'Acme', 'GPA?', 'answer', 'gpa'), seedPending(db, 'Beta', 'GPA?', 'answer', 'gpa')]
    const heard = seedPending(db, 'Gamma', 'How did you hear about us?', 'answer', 'apply.answers.heard_about_us')
    const all = await tools.data('list_applications')
    expect(all.pending_groups).toBeUndefined()
    expect(all.applications.find((row: Json) => row.id === heard)).toMatchObject({
      pending_blocker: 'answer', pending_key: 'apply.answers.heard_about_us',
    })
    const pending = await tools.data('list_applications', { status: ['saved', 'pending'] })
    expect(pending.pending_groups).toEqual([
      {
        blocker: 'answer', label: 'Answer Needed', key: 'gpa', count: 2, ids: [...gpa].reverse(),
        companies: [`Beta — Engineer ${postingCount - 1}`, `Acme — Engineer ${postingCount - 2}`],
        sample_pending_reason: 'GPA?', actions: [...PENDING_BLOCKERS.answer.actions], answered: false,
      },
      {
        blocker: 'answer', label: 'Answer Needed', key: 'apply.answers.heard_about_us', count: 1, ids: [heard],
        companies: [`Gamma — Engineer ${postingCount}`], sample_pending_reason: 'How did you hear about us?',
        actions: [...PENDING_BLOCKERS.answer.actions], answered: true,
      },
    ])
  })

  test('resolve_pending clears a whole group in one call and needs the track module', async () => {
    const ids = [seedPending(db, 'Acme', 'Code?', 'verification'), seedPending(db, 'Beta', 'Code?', 'verification')]
    const both = await tools.call('resolve_pending', { ids, blocker: 'verification', action: 'close' })
    expect(both.isError).toBe(true)
    expect(both.content[0]?.text).toContain(RESOLVE_PENDING_TARGET)
    const result = await tools.data('resolve_pending', { blocker: 'verification', action: 'applied_myself' })
    expect(result).toEqual({ changed: 2, ids, skipped: [] })
    for (const id of ids) expect(listEvents(db, id).at(-1)).toMatchObject({ to_status: 'applied', source: 'user' })

    writeFileSync(settings(), readFileSync(settings(), 'utf8').replace('track = true', 'track = false'))
    const disabled = await tools.call('resolve_pending', { ids, action: 'close' })
    expect(disabled.isError).toBe(true)
    expect(disabled.content[0]?.text).toContain(TRACK_DISABLED)
  })
})

describe('the dashboard API', () => {
  let db: Db
  let dash: Dashboard
  beforeEach(async () => {
    db = migratedDb(box.home)
    dash = await startDashboard({ home: box.home, port: 0, open: false, out: () => undefined })
  })
  afterEach(async () => {
    await dash.close()
    db.close()
  })

  const post = (body: unknown, headers: Record<string, string> = { 'X-JobDuck-Dashboard': '1' }) =>
    fetch(`${dash.url}/api/applications/pending/resolve`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: dash.url, ...headers }, body: JSON.stringify(body),
    })

  test('GET lists the groups and POST resolves one behind the mutation checks', async () => {
    const ids = [seedPending(db, 'Acme', 'Upload it.', 'user_action'), seedPending(db, 'Beta', 'Upload it.', 'user_action')]
    const listed = await (await fetch(`${dash.url}/api/applications/pending`)).json() as Json
    expect(listed.groups.map((group: Json) => [group.blocker, group.count])).toEqual([['user_action', 2]])

    expect((await post({ blocker: 'user_action', action: 'close' }, {})).status).toBe(403)
    expect((await post({ blocker: 'user_action', action: 'close' }, { 'X-JobDuck-Dashboard': '1', Origin: 'http://evil.example.com' })).status)
      .toBe(403)
    expect(getApplication(db, ids[0]!)?.status).toBe('pending')
    expect((await post({ action: 'close' })).status).toBe(400)
    expect((await post({ blocker: 'user_action', action: 'archive' })).status).toBe(400)

    const res = await post({ blocker: 'user_action', action: 'ready' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ changed: 2, ids, skipped: [] })
    for (const id of ids) {
      expect(getApplication(db, id)).toMatchObject({ status: 'pending', pending_blocker: 'ready' })
      expect(listEvents(db, id).at(-1)).toMatchObject({ source: 'dashboard' })
    }
    const refused = await post({ blocker: 'ready', action: 'ready' })
    expect(refused.status).toBe(400)
    const after = await (await fetch(`${dash.url}/api/applications/pending`)).json() as Json
    expect(after.groups).toMatchObject([{ blocker: 'ready', count: 2, actions: ['close', 'applied_myself'] }])
  })
})
