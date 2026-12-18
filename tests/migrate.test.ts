import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { type Db, openDb } from '../src/engine/db/client'
import {
  type Migration, MigrationFailedError, MigrationMismatchError, currentVersion, loadMigrations, migrate,
} from '../src/engine/db/migrate'
import { BACKUPS_DIR, dbPath } from '../src/engine/common/paths'
import { MIGRATIONS } from '../src/engine/common/assets'
import { defaultCvId } from '../src/engine/db/cvs'

let box: Sandbox
beforeEach(() => { box = sandbox() })
afterEach(() => box.cleanup())

test('migrations apply once and are idempotent', () => {
  const db = migratedDb(box.home)
  expect(currentVersion(db)).toBe(34)
  expect(migrate(db)).toEqual([])
  expect(currentVersion(db)).toBe(34)
  const rows = db.prepare('SELECT version FROM schema_migrations').all()
  expect(rows).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34].map((version) => ({ version })))
  db.close()
})

test('migration files are numbered and ordered', () => {
  expect(loadMigrations().map((m) => m.version)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34])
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
    'application_documents', 'application_events', 'applications', 'contact_events', 'contact_ties', 'contacts',
    'cv_approvals', 'cv_documents', 'cv_parts', 'cv_seals', 'cvs',
    'fact_draft_sets', 'fact_drafts', 'mail_sorts', 'mail_threads', 'outcomes', 'postings',
    'profile_block_versions', 'profile_fact_revisions', 'profile_facts', 'profile_skill_revisions', 'profile_skills',
    'scheduled_runs', 'schema_migrations', 'settings',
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
const DOCUMENT_COLUMNS = ['id', 'application_id', 'kind', 'path', 'sha256', 'added_at', 'original_name']
const CONTACT_COLUMNS = ['id', 'name', 'role', 'title', 'company', 'application_id', 'profile_url', 'email', 'channel',
  'status', 'relevance', 'created_at', 'updated_at', 'degree', 'department', 'team']
const CONTACT_TIE_COLUMNS = ['id', 'contact_id', 'kind', 'evidence', 'via', 'created_at']
const CONTACT_EVENT_COLUMNS = ['id', 'contact_id', 'kind', 'channel', 'body', 'from_status', 'to_status', 'occurred_at', 'created_at',
  'source', 'account']
const APPLICATION_COLUMNS = ['salary_min', 'salary_max', 'salary_offered', 'rsu', 'options', 'bonus', 'sign_on',
  'relocation_fee', 'currency', 'country_override', 'state_override', 'city_override']
const ASKED_COLUMNS = ['match_score', 'salary_asked', 'salary_asked_currency', 'poor_fit_reason']
const withAskedColumns = (rows: unknown[]) => (rows as Record<string, unknown>[])
  .map((row) => ({ ...row, ...Object.fromEntries(ASKED_COLUMNS.map((column) => [column, null])) }))
const SUBMISSION_COLUMNS = ['applied_via', 'approval', 'approved_at', 'confirmation_url', 'confirmation_ref']
const BACKFILLED_CV_ID = 1
const withCvColumns = (rows: unknown[]) => (rows as Record<string, unknown>[])
  .map((row) => ({ ...row, cv_id: BACKFILLED_CV_ID, ...Object.fromEntries(SUBMISSION_COLUMNS.map((column) => [column, null])) }))
const withReappliedFrom = (rows: unknown[]) => (rows as Record<string, unknown>[]).map((row) => ({ ...row, reapplied_from: null }))
const withPendingBlocker = (rows: unknown[]) =>
  (rows as Record<string, unknown>[]).map((row) => ({ ...row, pending_blocker: null, pending_key: null }))

test('migrations 019 to 023 run on a store at 018, keeping its CVs, and adds append-only CV documents that must be JSON objects', () => {
  mkdirSync(box.home, { recursive: true })
  const db = openDb(dbPath(box.home))
  migrate(db, loadMigrations().filter((m) => m.version <= 18))
  expect(currentVersion(db)).toBe(18)
  const now = new Date().toISOString()
  const cvId = Number(db.prepare("INSERT INTO cvs (kind, label, created_at) VALUES ('original', 'Mine', ?)").run(now).lastInsertRowid)
  const cvsBefore = db.prepare('SELECT * FROM cvs ORDER BY id').all()
  expect(migrate(db)).toEqual([19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34])
  expect(db.prepare('SELECT * FROM cvs ORDER BY id').all()).toEqual(cvsBefore)
  expect(columns(db, 'cv_documents')).toEqual(['cv_id', 'document', 'author', 'created_at'])
  const insert = (id: number, document: string, author: string) =>
    db.prepare('INSERT INTO cv_documents (cv_id, document, author, created_at) VALUES (?, ?, ?, ?)').run(id, document, author, now)
  expect(() => insert(cvId, '[]', 'user')).toThrow()
  expect(() => insert(cvId, 'not json', 'user')).toThrow()
  expect(() => insert(cvId, '{}', 'robot')).toThrow()
  expect(() => insert(999, '{}', 'user')).toThrow(/FOREIGN KEY/)
  insert(cvId, '{}', 'agent')
  expect(() => db.prepare('UPDATE cv_documents SET document = ?').run('{"a":1}')).toThrow(/never changes/)
  expect(() => db.prepare('DELETE FROM cv_documents').run()).toThrow(/never changes/)
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  db.close()
})

test('migration 023 adds append-only CV approvals, one per CV, that reference a CV and an optional posting', () => {
  mkdirSync(box.home, { recursive: true })
  const db = openDb(dbPath(box.home))
  migrate(db, loadMigrations().filter((m) => m.version <= 22))
  const now = new Date().toISOString()
  const cvId = Number(db.prepare("INSERT INTO cvs (kind, label, created_at) VALUES ('tailored', 'Acme', ?)").run(now).lastInsertRowid)
  const cvsBefore = db.prepare('SELECT * FROM cvs ORDER BY id').all()
  expect(migrate(db)).toEqual([23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34])
  expect(db.prepare('SELECT * FROM cvs ORDER BY id').all()).toEqual(cvsBefore)
  expect(columns(db, 'cv_approvals')).toEqual(['cv_id', 'posting_id', 'approved_at'])
  const insert = (id: number, postingId: number | null) =>
    db.prepare('INSERT INTO cv_approvals (cv_id, posting_id, approved_at) VALUES (?, ?, ?)').run(id, postingId, now)
  expect(() => insert(999, null)).toThrow(/FOREIGN KEY/)
  expect(() => insert(cvId, 999)).toThrow(/FOREIGN KEY/)
  insert(cvId, null)
  expect(() => insert(cvId, null)).toThrow(/UNIQUE|PRIMARY KEY/)
  expect(() => db.prepare('UPDATE cv_approvals SET approved_at = ?').run(now)).toThrow(/never changes/)
  expect(() => db.prepare('DELETE FROM cv_approvals').run()).toThrow(/never changes/)
  db.close()
})

test('migration 026 runs on a store at 025 with its applications intact, allows one open application per posting and links a reapplication', () => {
  const db = openDb(':memory:')
  migrate(db, loadMigrations().filter((m) => m.version <= 25))
  seedPosting(db)
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO applications (id, posting_id, status, closed_at, created_at, updated_at)
    VALUES (1, 1, 'deny_by_employer', ?, ?, ?)`).run(now, now, now)
  db.prepare(`INSERT INTO application_events (id, application_id, from_status, to_status, source, created_at)
    VALUES (1, 1, 'applied', 'deny_by_employer', 'agent', ?)`).run(now)
  expect(migrate(db, loadMigrations().filter((m) => m.version <= 25))).toEqual([])
  const before = db.prepare('SELECT * FROM applications ORDER BY id').all()
  const events = db.prepare('SELECT * FROM application_events ORDER BY id').all()

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 26))).toEqual([26])
  expect(db.prepare('SELECT * FROM applications ORDER BY id').all()).toEqual(withReappliedFrom(before))
  expect(db.prepare('SELECT * FROM application_events ORDER BY id').all()).toEqual(events)
  const insert = (id: number, status: string, reappliedFrom: number | null = null) => db.prepare(`INSERT INTO applications
    (id, posting_id, status, reapplied_from, created_at, updated_at) VALUES (?, 1, ?, ?, ?, ?)`).run(id, status, reappliedFrom, now, now)
  const open = (id: number, reappliedFrom: number | null = null) => insert(id, 'applied', reappliedFrom)
  open(2, 1)
  expect(() => open(3)).toThrow(/UNIQUE/)
  expect(() => insert(4, 'no_response', 999)).toThrow(/FOREIGN KEY/)
  db.prepare("UPDATE applications SET status = 'no_response' WHERE id = 2").run()
  open(5, 2)
  expect(db.prepare('SELECT id, reapplied_from FROM applications ORDER BY id').all())
    .toEqual([{ id: 1, reapplied_from: null }, { id: 2, reapplied_from: 1 }, { id: 5, reapplied_from: 2 }])
  db.close()
})

const indexes = (db: Db) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'applications' ORDER BY name")
  .all() as { name: string }[]).map((row) => row.name)

test('migration 027 restores one non-deleted application per posting on a store at 026, keeping its rows and reapplied_from', () => {
  const db = openDb(':memory:')
  migrate(db, loadMigrations().filter((m) => m.version <= 26))
  seedPosting(db)
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO applications (id, posting_id, status, closed_at, created_at, updated_at)
    VALUES (1, 1, 'deny_by_employer', ?, ?, ?)`).run(now, now, now)
  const kept = () => db.prepare('SELECT id, posting_id, status, closed_at, reapplied_from FROM applications ORDER BY id').all()
  const before = kept()
  expect(indexes(db)).toContain('applications_open_posting')

  expect(migrate(db)).toEqual([27, 28, 29, 30, 31, 32, 33, 34])
  expect(kept()).toEqual(before)
  expect(columns(db, 'applications')).toContain('reapplied_from')
  const names = indexes(db)
  expect(names).toContain('applications_live_posting')
  expect(names).not.toContain('applications_open_posting')
  expect(names).not.toContain('applications_posting')
  const insert = (id: number, deletedAt: string | null = null) => db.prepare(`INSERT INTO applications
    (id, posting_id, status, deleted_at, created_at, updated_at) VALUES (?, 1, 'applied', ?, ?, ?)`).run(id, deletedAt, now, now)
  expect(() => insert(2)).toThrow(/UNIQUE/)
  insert(3, now)
  expect(db.prepare('SELECT COUNT(*) AS n FROM applications WHERE posting_id = 1 AND deleted_at IS NULL').get()).toEqual({ n: 1 })
  db.close()
})

test('migration 027 soft-deletes the older of two live applications a 026 reapply left on one posting, keeping both rows and their events', () => {
  const db = openDb(':memory:')
  migrate(db, loadMigrations().filter((m) => m.version <= 26))
  seedPosting(db)
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO applications (id, posting_id, status, closed_at, created_at, updated_at)
    VALUES (1, 1, 'deny_by_employer', ?, ?, ?)`).run(now, now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, reapplied_from, applied_at, created_at, updated_at)
    VALUES (2, 1, 'applied', 1, ?, ?, ?)`).run(now, now, now)
  db.prepare(`INSERT INTO application_events (id, application_id, from_status, to_status, source, created_at)
    VALUES (1, 1, 'applied', 'deny_by_employer', 'agent', ?), (2, 2, NULL, 'applied', 'agent', ?)`).run(now, now)
  const events = db.prepare('SELECT * FROM application_events ORDER BY id').all()

  expect(migrate(db)).toEqual([27, 28, 29, 30, 31, 32, 33, 34])
  const rows = db.prepare('SELECT id, status, reapplied_from, deleted_at, updated_at FROM applications ORDER BY id')
    .all() as { id: number, status: string, reapplied_from: number | null, deleted_at: string | null, updated_at: string }[]
  expect(rows.map(({ id, status, reapplied_from }) => ({ id, status, reapplied_from }))).toEqual([
    { id: 1, status: 'deny_by_employer', reapplied_from: null }, { id: 2, status: 'applied', reapplied_from: 1 },
  ])
  const [older, newer] = rows
  expect(older?.deleted_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  expect(older?.updated_at).toBe(older?.deleted_at ?? '')
  expect(newer).toMatchObject({ deleted_at: null, updated_at: now })
  expect(db.prepare('SELECT * FROM application_events ORDER BY id').all()).toEqual(events)
  expect(indexes(db)).toContain('applications_live_posting')
  db.close()
})

test('migration 027 soft-deletes nothing on a store at 026 without two live applications on one posting', () => {
  const db = openDb(':memory:')
  migrate(db, loadMigrations().filter((m) => m.version <= 26))
  seedPosting(db)
  seedPosting(db, 2)
  const now = '2026-01-02T03:04:05.000Z'
  const insert = db.prepare(`INSERT INTO applications (id, posting_id, status, deleted_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)`)
  insert.run(1, 1, 'deny_by_employer', now, now, now)
  insert.run(2, 1, 'applied', null, now, now)
  insert.run(3, 2, 'saved', null, now, now)
  expect(migrate(db, loadMigrations().filter((m) => m.version <= 26))).toEqual([])
  const before = db.prepare('SELECT * FROM applications ORDER BY id').all()

  expect(migrate(db)).toEqual([27, 28, 29, 30, 31, 32, 33, 34])
  expect(db.prepare('SELECT * FROM applications ORDER BY id').all()).toEqual(withPendingBlocker(before))
  db.close()
})

test('migration 028 only adds a nullable account to contact events and mail threads, keeping every row', () => {
  const migration028 = loadMigrations().find((m) => m.version === 28)!
  expect(migration028.name).toBe('028_action_accounts.sql')
  const statements = migration028.sql.split(';').map((statement) => statement.trim()).filter(Boolean)
  expect(statements).toEqual(['ALTER TABLE contact_events ADD COLUMN account TEXT', 'ALTER TABLE mail_threads ADD COLUMN account TEXT'])

  const db = openDb(':memory:')
  migrate(db, loadMigrations().filter((m) => m.version <= 27))
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO contacts (id, name, role, company, status, created_at, updated_at)
    VALUES (1, 'Alex Example', 'recruiter', 'Acme', 'requested', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO contact_events (id, contact_id, kind, to_status, occurred_at, created_at)
    VALUES (1, 1, 'sent', 'requested', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO mail_threads (thread_id, latest_message_id, result, body_read, checked_at)
    VALUES ('t-1', 'm-1', 'rejections', 1, ?)`).run(now)
  const events = db.prepare('SELECT * FROM contact_events').all() as Record<string, unknown>[]
  const threads = db.prepare('SELECT * FROM mail_threads').all() as Record<string, unknown>[]

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 31))).toEqual([28, 29, 30, 31])
  expect(db.prepare('SELECT * FROM contact_events').all()).toEqual(events.map((row) => ({ ...row, account: null })))
  expect(db.prepare('SELECT * FROM mail_threads').all()).toEqual(threads.map((row) => ({ ...row, account: null })))
  for (const table of ['contact_events', 'mail_threads']) {
    const account = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string; notnull: number }[])
      .find((column) => column.name === 'account')
    expect(account).toMatchObject({ type: 'TEXT', notnull: 0 })
  }
  db.close()
})

test('migration 018 adds fact draft sets and drafts that check their target, status and selection and cascade', () => {
  const db = migratedDb(box.home)
  expect(columns(db, 'fact_draft_sets')).toEqual(['id', 'company', 'title', 'experience_index', 'target', 'note', 'status', 'source',
    'created_at', 'closed_at'])
  expect(columns(db, 'fact_drafts')).toEqual(['id', 'set_id', 'sort_order', 'selected', 'project', 'category', 'action', 'outcome',
    'metrics', 'skills', 'tools', 'basis', 'confidence', 'rationale'])
  const now = new Date().toISOString()
  const set = (target: string, status = 'open', closed: string | null = null) => db.prepare(`INSERT INTO fact_draft_sets
    (company, title, target, status, source, created_at, closed_at) VALUES ('Acme', 'Engineer', ?, ?, 'agent', ?, ?)`).run(target, status, now, closed)
  for (const target of ['fill_gaps', 'expand:5', 'expand:10']) expect(() => set(target)).not.toThrow()
  for (const target of ['expand:', 'expand:0', 'expand:5x', 'more']) expect(() => set(target)).toThrow()
  expect(() => set('fill_gaps', 'saved')).toThrow()
  expect(() => set('fill_gaps', 'open', now)).toThrow()
  expect(() => set('fill_gaps', 'merged', now)).toThrow()
  const draft = (selected: number) => db.prepare(`INSERT INTO fact_drafts (set_id, selected, project, category, action, basis)
    VALUES (1, ?, 'P', 'action', 'Did it.', 'stated')`).run(selected)
  expect(() => draft(1)).not.toThrow()
  expect(() => draft(2)).toThrow()
  db.prepare('DELETE FROM fact_draft_sets WHERE id = 1').run()
  expect(db.prepare('SELECT COUNT(*) AS n FROM fact_drafts').get()).toEqual({ n: 0 })
  db.close()
})

test('a fresh database reaches version 23 with the stage, pay, pending, profile fact, posting field, occurred_at, follow-up, outcome, scheduled run, application document match, asked salary, poor fit reason, contact, contact tie and contact event source columns', () => {
  const db = migratedDb(box.home)
  expect(currentVersion(db)).toBe(34)
  expect(columns(db, 'application_documents')).toEqual(DOCUMENT_COLUMNS)
  expect(columns(db, 'scheduled_runs')).toEqual(SCHEDULED_RUN_COLUMNS)
  expect(columns(db, 'outcomes')).toContain('scheduled_at')
  expect(columns(db, 'applications')).toContain('pending_reason')
  for (const column of STAGE_COLUMNS) expect(columns(db, 'application_events')).toContain(column)
  for (const column of ['occurred_at', 'kind', 'round_id']) expect(columns(db, 'application_events')).toContain(column)
  for (const column of [...APPLICATION_COLUMNS, ...ASKED_COLUMNS, 'cv_id', ...SUBMISSION_COLUMNS]) expect(columns(db, 'applications')).toContain(column)
  for (const column of POSTING_COLUMNS) expect(columns(db, 'postings')).toContain(column)
  const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[])
    .map((row) => row.name)
  expect(indexes).toContain('application_events_scheduled')
  expect(indexes).toContain('application_events_round')
  expect(indexes).toContain('profile_facts_status')
  expect(columns(db, 'profile_facts')).toEqual(FACT_COLUMNS)
  expect(columns(db, 'contacts')).toEqual(CONTACT_COLUMNS)
  expect(columns(db, 'contact_events')).toEqual(CONTACT_EVENT_COLUMNS)
  expect(columns(db, 'contact_ties')).toEqual(CONTACT_TIE_COLUMNS)
  for (const index of ['contacts_profile_url', 'contacts_email', 'contacts_application', 'contacts_status',
    'contact_events_contact', 'contact_events_kind', 'contact_ties_unique']) expect(indexes).toContain(index)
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

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 9))).toEqual([9])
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

test('a version 9 database with postings and applications migrates to version 23 with every row and foreign key intact', () => {
  mkdirSync(box.home, { recursive: true })
  const db = openDb(dbPath(box.home))
  expect(migrate(db, loadMigrations().filter((m) => m.version <= 9))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, work_mode, skills, field_sources,
      resolved_at, created_at, updated_at)
    VALUES (1, 'freehire', 'https://acme.com/jobs/1', 'acme.com/jobs/1', 'Engineer', 'Acme', 'remote', '["sql"]',
      '{"work_mode":"freehire"}', ?, ?, ?)`).run(now, now, now)
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (2, 'agent', 'https://globex.com/jobs/2', 'globex.com/jobs/2', 'Analyst', 'Globex', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, applied_at, created_at, updated_at)
    VALUES (1, 1, 'applied', ?, ?, ?)`).run(now, now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, created_at, updated_at) VALUES (2, 2, 'saved', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO application_events (id, application_id, from_status, to_status, source, created_at)
    VALUES (1, 1, 'saved', 'applied', 'agent', ?)`).run(now)
  db.prepare(`INSERT INTO outcomes (id, message_id, kind, received_at, application_id, status, created_at)
    VALUES (1, 'm1', 'rejection', ?, 2, 'matched', ?)`).run(now, now)
  const tables = ['postings', 'applications', 'application_events', 'outcomes']
  const before = Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()]))

  expect(migrate(db)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34])
  expect(currentVersion(db)).toBe(34)
  for (const table of tables) {
    const expected = table === 'applications' ? withPendingBlocker(withReappliedFrom(withCvColumns(withAskedColumns(before[table]!)))) : before[table]!
    expect(db.prepare(`SELECT * FROM ${table} ORDER BY id`).all()).toEqual(expected)
  }
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 })
  expect(() => db.prepare(`INSERT INTO applications (posting_id, status, created_at, updated_at)
    VALUES (99, 'saved', ?, ?)`).run(now, now)).toThrow()

  const posting = (id: number, url: string | null, key: string | null) => db.prepare(`INSERT INTO postings
    (id, source, url, url_key, title, company, created_at, updated_at) VALUES (?, 'manual', ?, ?, 'Role', 'Initech', ?, ?)`)
    .run(id, url, key, now, now)
  posting(3, null, null)
  posting(4, null, null)
  expect(() => posting(5, 'https://acme.com/jobs/1', 'acme.com/jobs/1')).toThrow()
  expect(() => posting(6, 'https://initech.com/x', null)).toThrow()

  const document = (applicationId: number, kind: string) => db.prepare(`INSERT INTO application_documents
    (application_id, kind, path, sha256, added_at) VALUES (?, ?, 'applications/acme-1/job-description.pdf', 'abc', ?)`)
    .run(applicationId, kind, now)
  document(1, 'job_description')
  expect(() => document(1, 'job_description')).toThrow()
  expect(() => document(1, 'cover_letter')).toThrow()
  expect(() => document(99, 'job_description')).toThrow()
  db.prepare('DELETE FROM application_events WHERE application_id = 1').run()
  db.prepare('DELETE FROM applications WHERE id = 1').run()
  expect(db.prepare('SELECT COUNT(*) AS n FROM application_documents').get()).toEqual({ n: 0 })
  db.close()
})

test('schema v2 check constraints reject bad stage and pay values', () => {
  const db = migratedDb(box.home)
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (1, 'manual', 'u', 'k', 't', 'c', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, cv_id, created_at, updated_at)
    VALUES (1, 1, 'applied', ?, ?, ?)`).run(defaultCvId(db), now, now)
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

const NEWEST_REVIEWED_MIGRATION = 9
const DESTRUCTIVE_SQL = /\b(DROP|RENAME)\s+COLUMN\b/i

const destructiveMigrations = (migrations: Migration[]) =>
  migrations.filter((m) => m.version > NEWEST_REVIEWED_MIGRATION && DESTRUCTIVE_SQL.test(m.sql)).map((m) => m.name)

test('no migration after the newest reviewed one drops or renames a column', () => {
  expect(destructiveMigrations(loadMigrations())).toEqual([])
})

test('the additive-only check catches a dropped or renamed column but allows a table rebuild', () => {
  const later = (name: string, sql: string) => ({ version: NEWEST_REVIEWED_MIGRATION + 1, name, sql })
  expect(destructiveMigrations([
    later('010_drop.sql', 'ALTER TABLE postings DROP COLUMN summary;'),
    later('010_rename.sql', 'alter table postings rename  column summary to blurb;'),
    later('010_rebuild.sql', 'CREATE TABLE t2 (a TEXT); INSERT INTO t2 SELECT a FROM t; DROP TABLE t; ALTER TABLE t2 RENAME TO t;'),
    { version: NEWEST_REVIEWED_MIGRATION, name: '009_old.sql', sql: 'ALTER TABLE x DROP COLUMN y;' },
  ])).toEqual(['010_drop.sql', '010_rename.sql'])
})

const fileDb = (home: string) => {
  mkdirSync(home, { recursive: true })
  return openDb(dbPath(home))
}
const backups = (home: string) => existsSync(join(home, BACKUPS_DIR)) ? readdirSync(join(home, BACKUPS_DIR)) : []
const seedPosting = (db: Db, id = 1) => {
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (?, 'manual', ?, ?, 'Engineer', 'Acme', ?, ?)`).run(id, `https://acme.com/jobs/${id}`, `acme.com/jobs/${id}`, now, now)
}

test('migration 011 deletes the stored visa_transfer answer and leaves every other row intact', () => {
  const db = openDb(':memory:')
  migrate(db, loadMigrations().filter((m) => m.version <= 10))
  const now = '2026-01-02T03:04:05.000Z'
  const put = db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
  for (const [key, value] of [
    ['profile.visa_transfer', 'true'], ['profile.sponsorship_required', 'true'], ['profile.start_date', '"Two weeks"'],
    ['visa_transfer', '"kept"'], ['profile_migration', '{}'],
  ]) put.run(key, value, now)
  const others = db.prepare("SELECT * FROM settings WHERE key <> 'profile.visa_transfer' ORDER BY key").all()

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 11))).toEqual([11])
  expect(db.prepare('SELECT * FROM settings ORDER BY key').all()).toEqual(others)
  db.close()
})

test('migration 013 keeps every application row, adds null match and asked salary columns and checks their range', () => {
  const db = openDb(':memory:')
  migrate(db, loadMigrations().filter((m) => m.version <= 12))
  seedPosting(db)
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO applications (id, posting_id, status, salary_offered, currency, created_at, updated_at)
    VALUES (1, 1, 'offered', 120000, 'USD', ?, ?)`).run(now, now)
  const before = db.prepare('SELECT * FROM applications ORDER BY id').all()

  expect(migrate(db)).toEqual([13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34])
  expect(db.prepare('SELECT * FROM applications ORDER BY id').all()).toEqual(withPendingBlocker(withReappliedFrom(withCvColumns(withAskedColumns(before)))))
  const set = (column: string, value: unknown) => db.prepare(`UPDATE applications SET ${column} = ? WHERE id = 1`).run(value as number)
  set('match_score', 0)
  set('match_score', 100)
  set('salary_asked', 0)
  set('salary_asked_currency', 'EUR')
  expect(() => set('match_score', 101)).toThrow()
  expect(() => set('match_score', -1)).toThrow()
  expect(() => set('salary_asked', -1)).toThrow()
  db.close()
})

test('a file store is snapshotted with every row before its first pending migration runs', () => {
  const db = fileDb(box.home)
  migrate(db, loadMigrations().filter((m) => m.version <= 8))
  seedPosting(db)
  const postings = db.prepare('SELECT * FROM postings').all()
  expect(backups(box.home)).toEqual([])

  expect(migrate(db)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34])
  const files = backups(box.home)
  expect(files).toHaveLength(1)
  expect(files[0]).toMatch(/^jobduck-[0-9T-]+Z-m8-to-m34\.db$/)
  db.close()

  const snapshot = openDb(join(box.home, BACKUPS_DIR, files[0]!), { readonly: true })
  expect(snapshot.prepare('SELECT * FROM postings').all()).toEqual(postings)
  expect(currentVersion(snapshot)).toBe(8)
  expect(snapshot.prepare("SELECT 1 FROM sqlite_master WHERE name = 'scheduled_runs'").get()).toBeNull()
  snapshot.close()
})

test('no snapshot is written when nothing is pending or the store is in memory', () => {
  const db = migratedDb(box.home)
  expect(migrate(db)).toEqual([])
  db.close()
  expect(backups(box.home)).toEqual([])
  const memory = openDb(':memory:')
  migrate(memory, loadMigrations().filter((m) => m.version <= 8))
  expect(migrate(memory)).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34])
  memory.close()
})

test('a failing migration names the snapshot, leaves the store as it was and the snapshot holds its rows', () => {
  const db = fileDb(box.home)
  migrate(db)
  seedPosting(db)
  const broken = [...loadMigrations(), { version: 99, name: '099_broken.sql', sql: 'ALTER TABLE postings ADD COLUMN x TEXT; SELECT * FROM nowhere;' }]
  let error: unknown
  try { migrate(db, broken) } catch (caught) { error = caught }
  expect(error).toBeInstanceOf(MigrationFailedError)
  const snapshot = realpathSync(join(box.home, BACKUPS_DIR, backups(box.home)[0]!))
  expect((error as MigrationFailedError).snapshot).toBe(snapshot)
  expect((error as Error).message).toContain('099_broken.sql')
  expect((error as Error).message).toContain(snapshot)
  expect(currentVersion(db)).toBe(34)
  expect(columns(db, 'postings')).not.toContain('x')
  const postings = db.prepare('SELECT * FROM postings').all()
  db.close()
  const copy = openDb(snapshot, { readonly: true })
  expect(copy.prepare('SELECT * FROM postings').all()).toEqual(postings)
  copy.close()
})

test('each applied migration records its file name, and rows from before get theirs filled', () => {
  const db = fileDb(box.home)
  db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)')
  const first = loadMigrations().filter((m) => m.version <= 2)
  for (const m of first) {
    db.exec(m.sql)
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(m.version, '2026-01-01T00:00:00.000Z')
  }
  migrate(db)
  expect(db.prepare('SELECT version, name FROM schema_migrations ORDER BY version').all())
    .toEqual(loadMigrations().map(({ version, name }) => ({ version, name })))
  db.close()
})

test('a store whose applied migration has another name is refused, naming both, and left unchanged', () => {
  const db = fileDb(box.home)
  migrate(db, loadMigrations().filter((m) => m.version <= 8))
  seedPosting(db)
  db.prepare("UPDATE schema_migrations SET name = '008_salary_bands.sql' WHERE version = 8").run()
  const before = db.prepare('SELECT * FROM schema_migrations ORDER BY version').all()

  let error: unknown
  try { migrate(db) } catch (caught) { error = caught }
  expect(error).toBeInstanceOf(MigrationMismatchError)
  expect((error as Error).message).toContain('008_salary_bands.sql')
  expect((error as Error).message).toContain('008_outcome_kinds.sql')
  expect((error as MigrationMismatchError).version).toBe(8)
  expect(db.prepare('SELECT * FROM schema_migrations ORDER BY version').all()).toEqual(before)
  expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'scheduled_runs'").get()).toBeNull()
  expect(backups(box.home)).toEqual([])
  db.close()
})

test('a store with migrations newer than the build opens, applies nothing and keeps the unknown rows', () => {
  const db = fileDb(box.home)
  const newer = [...loadMigrations(), { version: 99, name: '099_interview_notes.sql', sql: 'ALTER TABLE applications ADD COLUMN interview_notes TEXT;' }]
  migrate(db, newer)
  seedPosting(db)
  const before = db.prepare('SELECT * FROM schema_migrations ORDER BY version').all()

  expect(migrate(db)).toEqual([])
  expect(db.prepare('SELECT * FROM schema_migrations ORDER BY version').all()).toEqual(before)
  expect(currentVersion(db)).toBe(99)
  expect(columns(db, 'applications')).toContain('interview_notes')
  expect(db.prepare('SELECT COUNT(*) AS n FROM postings').get()).toEqual({ n: 1 })
  expect(backups(box.home)).toEqual([])
  db.close()
})

const upTo = (version: number) => loadMigrations().filter((m) => m.version <= version)
const recorded = (db: Db) => (db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as { version: number }[])
  .map((row) => row.version)
const SYNTHETIC_NOTES: Migration = {
  version: 19, name: '019_synthetic_notes.sql', sql: 'CREATE TABLE synthetic_notes (id INTEGER PRIMARY KEY, body TEXT);',
}
const SYNTHETIC_TAGS: Migration = {
  version: 20, name: '020_synthetic_tags.sql', sql: 'ALTER TABLE synthetic_notes ADD COLUMN tag TEXT;',
}

test('a store missing a version below its highest gets it applied, in version order, and recorded', () => {
  const db = fileDb(box.home)
  const store = [...upTo(18), ...loadMigrations().filter((m) => m.version === 22)]
  migrate(db, store)
  expect(recorded(db)).toEqual([...upTo(18).map((m) => m.version), 22])

  expect(migrate(db, [...store, SYNTHETIC_TAGS, SYNTHETIC_NOTES])).toEqual([19, 20])
  expect(recorded(db)).toEqual([...upTo(18).map((m) => m.version), 19, 20, 22])
  expect(db.prepare('SELECT name FROM schema_migrations WHERE version = 19').get()).toEqual({ name: '019_synthetic_notes.sql' })
  expect(columns(db, 'synthetic_notes')).toEqual(['id', 'body', 'tag'])
  expect(migrate(db, [...store, SYNTHETIC_NOTES, SYNTHETIC_TAGS])).toEqual([])
  db.close()
})

test('a lower version recorded under another name is refused and the store is left unchanged', () => {
  const db = fileDb(box.home)
  migrate(db, [...upTo(18), SYNTHETIC_NOTES])
  const before = db.prepare('SELECT * FROM schema_migrations ORDER BY version').all()
  const otherBranch = [...upTo(18), { ...SYNTHETIC_NOTES, name: '019_other_branch.sql' }, ...loadMigrations().filter((m) => m.version > 18)]

  let error: unknown
  try { migrate(db, otherBranch) } catch (caught) { error = caught }
  expect(error).toBeInstanceOf(MigrationMismatchError)
  expect((error as MigrationMismatchError).version).toBe(19)
  expect(db.prepare('SELECT * FROM schema_migrations ORDER BY version').all()).toEqual(before)
  expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'cv_documents'").get()).toBeNull()
  expect(backups(box.home)).toEqual([])
  db.close()
})

test('a contacts table referencing applications keeps its links when 013-018 rebuild applications', () => {
  const contacts: Migration = {
    version: 19,
    name: '019_synthetic_contacts.sql',
    sql: `CREATE TABLE contacts (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      application_id INTEGER REFERENCES applications(id)
    );`,
  }
  const db = fileDb(box.home)
  expect(migrate(db, [...upTo(12), contacts])).toEqual([...upTo(12).map((m) => m.version), 19])
  seedPosting(db)
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO applications (id, posting_id, status, applied_at, created_at, updated_at)
    VALUES (7, 1, 'applied', ?, ?, ?)`).run(now, now, now)
  db.prepare("INSERT INTO contacts (id, name, application_id) VALUES (1, 'A Recruiter', 7)").run()

  expect(migrate(db, [...upTo(18), contacts])).toEqual([13, 14, 15, 16, 17, 18])
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(db.prepare('SELECT application_id FROM contacts WHERE id = 1').get()).toEqual({ application_id: 7 })
  expect(db.prepare('SELECT id FROM applications').all()).toEqual([{ id: 7 }])
  db.close()
})

test('migration 029 only widens mail_sorts.outcome to wrong_account, keeping every row, the index and the mail_threads link', () => {
  const migration029 = loadMigrations().find((m) => m.version === 29)!
  expect(migration029.name).toBe('029_mail_sort_account_outcome.sql')
  expect(MIGRATIONS.find((file) => file.name === migration029.name)?.sql).toBe(migration029.sql)

  const db = openDb(':memory:')
  migrate(db, loadMigrations().filter((m) => m.version <= 28))
  const now = '2026-01-02T03:04:05.000Z'
  const insertSort = db.prepare(`INSERT INTO mail_sorts (id, started_at, finished_at, source, host, outcome, applications, rejections,
    untouched, detail, error) VALUES (?, ?, ?, ?, 'claude', ?, ?, ?, ?, ?, ?)`)
  insertSort.run(1, now, now, 'dashboard', 'sorted', 3, 1, 12, null, null)
  insertSort.run(2, now, now, 'schedule', 'no_mail_tool', null, null, null, 'needs-auth', null)
  insertSort.run(3, now, now, 'dashboard', 'signed_out', null, null, null, null, null)
  insertSort.run(4, now, now, 'schedule', 'failed', null, null, null, null, 'exited with code 1')
  insertSort.run(5, now, null, 'dashboard', null, null, null, null, null, null)
  expect(() => insertSort.run(6, now, now, 'dashboard', 'wrong_account', null, null, null, null, null)).toThrow(/CHECK/)
  db.prepare(`INSERT INTO mail_threads (thread_id, latest_message_id, result, body_read, sort_id, checked_at, account)
    VALUES ('t-1', 'm-1', 'rejections', 1, 1, ?, 'you@example.com')`).run(now)
  const sorts = db.prepare('SELECT * FROM mail_sorts ORDER BY id').all()
  const threads = db.prepare('SELECT * FROM mail_threads').all()

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 31))).toEqual([29, 30, 31])
  expect(db.prepare('SELECT * FROM mail_sorts ORDER BY id').all()).toEqual(sorts)
  expect(db.prepare('SELECT * FROM mail_threads').all()).toEqual(threads)
  insertSort.run(6, now, now, 'dashboard', 'wrong_account', null, null, null, null, null)
  expect(() => insertSort.run(7, now, now, 'dashboard', 'unknown', null, null, null, null, null)).toThrow(/CHECK/)
  expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'mail_sorts' AND name = 'mail_sorts_started'").get())
    .toEqual({ name: 'mail_sorts_started' })
  expect(() => db.prepare(`INSERT INTO mail_threads (thread_id, latest_message_id, result, body_read, sort_id, checked_at)
    VALUES ('t-2', 'm-2', 'applications', 1, 999, ?)`).run(now)).toThrow(/FOREIGN KEY/)
  db.close()
})

test('migration 034 adds a null mail_sorts.searched_after and a zero window_recorded to every existing row and leaves the rows otherwise unchanged', () => {
  const migration034 = loadMigrations().find((m) => m.version === 34)!
  expect(migration034.name).toBe('034_mail_sort_window.sql')
  expect(MIGRATIONS.find((file) => file.name === migration034.name)?.sql).toBe(migration034.sql)

  const db = openDb(':memory:')
  migrate(db, loadMigrations().filter((m) => m.version <= 33))
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO mail_sorts (id, started_at, finished_at, source, host, outcome, applications, rejections, untouched)
    VALUES (1, ?, ?, 'dashboard', 'claude', 'sorted', 3, 1, 12)`).run(now, now)
  const before = db.prepare('SELECT * FROM mail_sorts').all() as Record<string, unknown>[]

  expect(migrate(db, loadMigrations().filter((m) => m.version <= 34))).toEqual([34])
  expect(db.prepare('SELECT * FROM mail_sorts').all()).toEqual(before.map((row) => ({ ...row, searched_after: null, window_recorded: 0 })))
  db.prepare(`INSERT INTO mail_sorts (id, started_at, source, host, searched_after)
    VALUES (2, ?, 'schedule', 'claude', ?)`).run(now, now)
  expect(db.prepare('SELECT searched_after, window_recorded FROM mail_sorts WHERE id = 2').get())
    .toEqual({ searched_after: now, window_recorded: 0 })
  db.close()
})
