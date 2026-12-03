import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { openDb } from '../src/engine/db/client'
import { currentVersion, loadMigrations, migrate } from '../src/engine/db/migrate'
import { dbPath } from '../src/engine/common/paths'

let box: Sandbox
beforeEach(() => { box = sandbox() })
afterEach(() => box.cleanup())

test('migrations apply once and are idempotent', () => {
  const db = migratedDb(box.home)
  expect(currentVersion(db)).toBe(9)
  expect(migrate(db)).toEqual([])
  expect(currentVersion(db)).toBe(9)
  const rows = db.prepare('SELECT version FROM schema_migrations').all()
  expect(rows).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((version) => ({ version })))
  db.close()
})

test('migration files are numbered and ordered', () => {
  expect(loadMigrations().map((m) => m.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  const loaded = loadMigrations([
    { name: '010_ten.sql', sql: 'ten' }, { name: 'notes.txt', sql: 'x' }, { name: '002_two.sql', sql: 'two' },
  ])
  expect(loaded).toEqual([{ version: 2, name: '002_two.sql', sql: 'two' }, { version: 10, name: '010_ten.sql', sql: 'ten' }])
})

test('the schema creates the expected tables', () => {
  const db = migratedDb(box.home)
  const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[])
    .map((row) => row.name)
  expect(tables).toEqual([
    'application_events', 'applications', 'outcomes', 'postings', 'profile_facts', 'scheduled_runs', 'schema_migrations',
    'settings',
  ])
  expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
  db.close()
})

test('check constraints reject unknown vocabularies', () => {
  const db = migratedDb(box.home)
  const now = new Date().toISOString()
  expect(() => db.prepare(`INSERT INTO postings (source, url, url_key, title, company, created_at, updated_at)
    VALUES ('scraper', 'u', 'k', 't', 'c', ?, ?)`).run(now, now)).toThrow()
  expect(() => db.prepare(`INSERT INTO outcomes (message_id, kind, received_at, status, created_at)
    VALUES ('m', 'promotion', ?, 'pending', ?)`).run(now, now)).toThrow()
  expect(() => db.prepare(`INSERT INTO outcomes (message_id, kind, received_at, status, created_at)
    VALUES ('m', 'offer', ?, 'confirmed', ?)`).run(now, now)).toThrow()
  db.close()
})

const columns = (db: ReturnType<typeof migratedDb>, table: string) =>
  (db.prepare('SELECT name FROM pragma_table_info(?)').all(table) as { name: string }[]).map((row) => row.name)

const STAGE_COLUMNS = ['stage_type', 'scheduled_at', 'outcome']
const FACT_COLUMNS = ['id', 'slug', 'company', 'role', 'project', 'category', 'action', 'outcome', 'metrics', 'skills',
  'tools', 'basis', 'confidence', 'rationale', 'status', 'sort_order', 'created_at', 'updated_at']
const POSTING_COLUMNS = ['seniority', 'education_level', 'min_experience_years', 'closed_at', 'summary', 'skills',
  'requirements', 'requires_clearance', 'pay_stated', 'field_sources', 'resolved_at']
const SCHEDULED_RUN_COLUMNS = ['id', 'started_at', 'finished_at', 'mode', 'host', 'exit_code', 'found', 'applied', 'pending', 'error']
const APPLICATION_COLUMNS = ['salary_min', 'salary_max', 'salary_offered', 'rsu', 'options', 'bonus', 'sign_on',
  'relocation_fee', 'currency', 'country_override', 'state_override', 'city_override']

test('a fresh database reaches version 9 with the stage, pay, pending, profile fact, posting field, occurred_at, follow-up, outcome and scheduled run columns', () => {
  const db = migratedDb(box.home)
  expect(currentVersion(db)).toBe(9)
  expect(columns(db, 'scheduled_runs')).toEqual(SCHEDULED_RUN_COLUMNS)
  expect(columns(db, 'outcomes')).toContain('scheduled_at')
  expect(columns(db, 'applications')).toContain('pending_reason')
  for (const column of STAGE_COLUMNS) expect(columns(db, 'application_events')).toContain(column)
  for (const column of ['occurred_at', 'kind', 'round_id']) expect(columns(db, 'application_events')).toContain(column)
  for (const column of APPLICATION_COLUMNS) expect(columns(db, 'applications')).toContain(column)
  for (const column of POSTING_COLUMNS) expect(columns(db, 'postings')).toContain(column)
  const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[])
    .map((row) => row.name)
  expect(indexes).toContain('application_events_scheduled')
  expect(indexes).toContain('application_events_round')
  expect(indexes).toContain('profile_facts_status')
  expect(columns(db, 'profile_facts')).toEqual(FACT_COLUMNS)
  db.close()
})

test('a version 1 database with rows migrates to version 2 and keeps its rows', () => {
  mkdirSync(box.home, { recursive: true })
  const db = openDb(dbPath(box.home))
  expect(migrate(db, loadMigrations().filter((m) => m.version === 1))).toEqual([1])
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (1, 'manual', 'https://acme.com/jobs/1', 'acme.com/jobs/1', 'Engineer', 'Acme', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, applied_at, note, created_at, updated_at)
    VALUES (1, 1, 'interviewing', ?, 'phone screen', ?, ?)`).run(now, now, now)
  db.prepare(`INSERT INTO application_events (id, application_id, from_status, to_status, source, metadata, created_at)
    VALUES (1, 1, 'applied', 'interviewing', 'user', '{"stage":"phone_screen"}', ?)`).run(now)
  const before = {
    applications: db.prepare('SELECT * FROM applications').all(),
    events: db.prepare('SELECT * FROM application_events').all(),
  }

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 2))).toEqual([2])
  expect(currentVersion(db)).toBe(2)
  const applications = db.prepare('SELECT * FROM applications').all() as Record<string, unknown>[]
  const events = db.prepare('SELECT * FROM application_events').all() as Record<string, unknown>[]
  expect(applications).toEqual((before.applications as Record<string, unknown>[]).map((row) => ({
    ...row, ...Object.fromEntries(APPLICATION_COLUMNS.map((column) => [column, null])),
  })))
  expect(events).toEqual((before.events as Record<string, unknown>[]).map((row) => ({
    ...row, ...Object.fromEntries(STAGE_COLUMNS.map((column) => [column, null])),
  })))
  db.close()
})

test('a version 5 database with events migrates to version 6 with a null occurred_at on every event', () => {
  mkdirSync(box.home, { recursive: true })
  const db = openDb(dbPath(box.home))
  expect(migrate(db, loadMigrations().filter((m) => m.version <= 5))).toEqual([1, 2, 3, 4, 5])
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (1, 'manual', 'https://acme.com/jobs/1', 'acme.com/jobs/1', 'Engineer', 'Acme', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, applied_at, created_at, updated_at)
    VALUES (1, 1, 'applied', ?, ?, ?)`).run(now, now, now)
  db.prepare(`INSERT INTO application_events (id, application_id, from_status, to_status, source, created_at)
    VALUES (1, 1, 'saved', 'applied', 'user', ?)`).run(now)
  const before = db.prepare('SELECT * FROM application_events').all() as Record<string, unknown>[]

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 6))).toEqual([6])
  expect(currentVersion(db)).toBe(6)
  expect(db.prepare('SELECT * FROM application_events').all()).toEqual(before.map((row) => ({ ...row, occurred_at: null })))
  db.prepare("UPDATE application_events SET occurred_at = '2026-01-01' WHERE id = 1").run()
  expect(db.prepare('SELECT occurred_at FROM application_events WHERE id = 1').get()).toEqual({ occurred_at: '2026-01-01' })
  db.close()
})

test('a version 6 database migrates to version 7 with null kind and round_id, checked and cascading', () => {
  mkdirSync(box.home, { recursive: true })
  const db = openDb(dbPath(box.home))
  expect(migrate(db, loadMigrations().filter((m) => m.version <= 6))).toEqual([1, 2, 3, 4, 5, 6])
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (1, 'manual', 'https://acme.com/jobs/1', 'acme.com/jobs/1', 'Engineer', 'Acme', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, applied_at, created_at, updated_at)
    VALUES (1, 1, 'interviewing', ?, ?, ?)`).run(now, now, now)
  db.prepare(`INSERT INTO application_events (id, application_id, from_status, to_status, source, stage_type, outcome, created_at)
    VALUES (1, 1, 'applied', 'interviewing', 'user', 'technical', 'pending', ?)`).run(now)
  const before = db.prepare('SELECT * FROM application_events').all() as Record<string, unknown>[]

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 7))).toEqual([7])
  expect(currentVersion(db)).toBe(7)
  expect(db.prepare('SELECT * FROM application_events').all()).toEqual(before.map((row) => ({ ...row, kind: null, round_id: null })))
  const followUp = (kind: string, roundId: number) => db.prepare(`INSERT INTO application_events
    (application_id, from_status, to_status, source, kind, round_id, created_at)
    VALUES (1, 'interviewing', 'interviewing', 'agent', ?, ?, ?)`).run(kind, roundId, now)
  expect(() => followUp('nudge', 1)).toThrow()
  expect(() => followUp('follow_up_sent', 99)).toThrow()
  followUp('follow_up_sent', 1)
  db.prepare('DELETE FROM application_events WHERE id = 1').run()
  expect(db.prepare('SELECT COUNT(*) AS n FROM application_events').get()).toEqual({ n: 0 })
  db.close()
})

test('a version 7 database with rejection outcomes migrates to version 8 without loss and accepts the new kinds', () => {
  mkdirSync(box.home, { recursive: true })
  const db = openDb(dbPath(box.home))
  expect(migrate(db, loadMigrations().filter((m) => m.version <= 7))).toEqual([1, 2, 3, 4, 5, 6, 7])
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (1, 'manual', 'https://acme.com/jobs/1', 'acme.com/jobs/1', 'Engineer', 'Acme', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, applied_at, created_at, updated_at)
    VALUES (1, 1, 'deny_by_employer', ?, ?, ?)`).run(now, now, now)
  db.prepare(`INSERT INTO outcomes (id, message_id, kind, company, title, job_url, job_ref, received_at, application_id, status,
      matched_by, candidates, synced_at, created_at)
    VALUES (4, 'm4', 'rejection', 'Acme', 'Engineer', 'https://acme.com/jobs/1', 'R-1', ?, 1, 'matched', 'url', NULL, ?, ?)`)
    .run(now, now, now)
  db.prepare(`INSERT INTO outcomes (id, message_id, kind, company, received_at, status, candidates, created_at)
    VALUES (9, 'm9', 'rejection', 'Globex', ?, 'needs_match', '[{"application_id":1}]', ?)`).run(now, now)
  const before = db.prepare('SELECT * FROM outcomes ORDER BY id').all() as Record<string, unknown>[]

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 8))).toEqual([8])
  expect(currentVersion(db)).toBe(8)
  expect(db.prepare('SELECT * FROM outcomes ORDER BY id').all()).toEqual(before.map((row) => ({ ...row, scheduled_at: null })))
  const insert = (messageId: string, kind: string, status: string) => db.prepare(`INSERT INTO outcomes
    (message_id, kind, received_at, status, scheduled_at, created_at) VALUES (?, ?, ?, ?, '2026-01-09', ?)`)
    .run(messageId, kind, now, status, now)
  for (const kind of ['interview_invite', 'assessment', 'offer']) insert(`s-${kind}`, kind, 'awaiting_confirm')
  expect(() => insert('bad', 'promotion', 'pending')).toThrow()
  expect(() => insert('m4', 'offer', 'pending')).toThrow()
  db.prepare('DELETE FROM applications WHERE id = 1').run()
  expect(db.prepare('SELECT application_id FROM outcomes WHERE id = 4').get()).toEqual({ application_id: null })
  db.close()
})

test('a version 8 database with rows migrates to version 9 with an empty scheduled_runs table that checks its mode and counts', () => {
  mkdirSync(box.home, { recursive: true })
  const db = openDb(dbPath(box.home))
  expect(migrate(db, loadMigrations().filter((m) => m.version <= 8))).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (1, 'manual', 'https://acme.com/jobs/1', 'acme.com/jobs/1', 'Engineer', 'Acme', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, created_at, updated_at) VALUES (1, 1, 'saved', ?, ?)`).run(now, now)
  const before = db.prepare('SELECT * FROM applications').all()

  expect(migrate(db)).toEqual([9])
  expect(currentVersion(db)).toBe(9)
  expect(db.prepare('SELECT * FROM applications').all()).toEqual(before)
  expect(db.prepare('SELECT COUNT(*) AS n FROM scheduled_runs').get()).toEqual({ n: 0 })
  const insert = (mode: string, found: number | null) => db.prepare(`INSERT INTO scheduled_runs (started_at, mode, host, found)
    VALUES (?, ?, 'claude', ?)`).run(now, mode, found)
  insert('find_only', null)
  insert('apply', 3)
  expect(() => insert('submit_everything', null)).toThrow()
  expect(() => insert('apply', -1)).toThrow()
  expect(() => db.prepare("INSERT INTO scheduled_runs (mode, host) VALUES ('apply', 'claude')").run()).toThrow()
  const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[]).map((row) => row.name)
  expect(indexes).toContain('scheduled_runs_started')
  db.close()
})

test('schema v2 check constraints reject bad stage and pay values', () => {
  const db = migratedDb(box.home)
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (1, 'manual', 'u', 'k', 't', 'c', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, created_at, updated_at)
    VALUES (1, 1, 'applied', ?, ?)`).run(now, now)
  const event = (column: string, value: string) => db.prepare(`INSERT INTO application_events
    (application_id, to_status, source, ${column}, created_at) VALUES (1, 'interviewing', 'user', ?, ?)`).run(value, now)
  expect(() => event('stage_type', 'lunch')).toThrow()
  expect(() => event('outcome', 'maybe')).toThrow()
  event('stage_type', 'technical')
  const update = (column: string, value: unknown) =>
    db.prepare(`UPDATE applications SET ${column} = ? WHERE id = 1`).run(value)
  expect(() => update('salary_min', -1)).toThrow()
  expect(() => update('currency', 'US')).toThrow()
  expect(() => update('country_override', 'us')).toThrow()
  expect(() => update('country_override', 'USA')).toThrow()
  update('country_override', 'US')
  update('currency', 'USD')
  db.close()
})

test('a version 2 database with rows migrates to version 3 and keeps its rows', () => {
  mkdirSync(box.home, { recursive: true })
  const db = openDb(dbPath(box.home))
  expect(migrate(db, loadMigrations().filter((m) => m.version <= 2))).toEqual([1, 2])
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (1, 'manual', 'https://acme.com/jobs/1', 'acme.com/jobs/1', 'Engineer', 'Acme', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, salary_offered, currency, created_at, updated_at)
    VALUES (1, 1, 'offered', 150000, 'USD', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO application_events (id, application_id, to_status, source, stage_type, scheduled_at, outcome, created_at)
    VALUES (1, 1, 'interviewing', 'user', 'technical', '2026-01-05', 'advanced', ?)`).run(now)
  const tables = ['postings', 'applications', 'application_events', 'outcomes', 'settings']
  const before = Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT * FROM ${table}`).all()]))

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 3))).toEqual([3])
  expect(currentVersion(db)).toBe(3)
  for (const table of tables) expect(db.prepare(`SELECT * FROM ${table}`).all()).toEqual(before[table]!)
  expect(db.prepare('SELECT COUNT(*) AS n FROM profile_facts').get()).toEqual({ n: 0 })
  db.close()
})

test('schema v3 check constraints reject bad profile fact values', () => {
  const db = migratedDb(box.home)
  const now = new Date().toISOString()
  const insert = (overrides: Record<string, unknown> = {}) => {
    const row = { slug: null, project: 'Pipeline Migration', category: 'action', action: 'Moved jobs.', basis: 'stated', ...overrides }
    const keys = Object.keys(row)
    db.prepare(`INSERT INTO profile_facts (${keys.join(', ')}, created_at, updated_at)
      VALUES (${keys.map(() => '?').join(', ')}, ?, ?)`).run(...Object.values(row), now, now)
  }
  expect(() => insert({ category: 'hobby' })).toThrow()
  expect(() => insert({ basis: 'guessed' })).toThrow()
  expect(() => insert({ confidence: 'certain' })).toThrow()
  expect(() => insert({ status: 'done' })).toThrow()
  expect(() => insert({ skills: 'sql' })).toThrow()
  expect(() => insert({ tools: '{"a":1}' })).toThrow()
  expect(() => insert({ project: null })).toThrow()
  insert({ slug: 'pm-001', skills: '["sql"]' })
  expect(() => insert({ slug: 'pm-001' })).toThrow()
  insert()
  insert()
  expect(db.prepare("SELECT status, sort_order FROM profile_facts WHERE slug = 'pm-001'").get())
    .toEqual({ status: 'proposed', sort_order: 0 })
  db.close()
})
