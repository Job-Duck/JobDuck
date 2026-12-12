import { mkdirSync } from 'node:fs'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { type Sandbox, migratedDb, sandbox, sortCounts } from './helpers'
import { MIGRATIONS } from '../src/engine/common/assets'
import { dbPath } from '../src/engine/common/paths'
import { type Db, openDb } from '../src/engine/db/client'
import { loadMigrations, migrate } from '../src/engine/db/migrate'
import { finishMailSort, startMailSort } from '../src/engine/db/mail-sorts'
import {
  countThreadsForSort, KEPT_MAIL_KINDS, listNeedsYou, MAIL_THREAD_KINDS, MAIL_THREAD_REASONS, MAIL_THREAD_RESULTS, markNeedsYouHandled,
  type MailThreadVerdict, recordMailThreads, RETRY_REASONS, threadsToRead,
} from '../src/engine/db/mail-threads'
import { createApplication } from '../src/engine/db/applications'
import { addStage } from '../src/engine/db/interviews'
import { upsertPosting } from '../src/engine/db/postings'

let box: Sandbox
let db: Db

beforeEach(() => {
  box = sandbox()
  db = migratedDb(box.home)
})

afterEach(() => {
  db.close()
  box.cleanup()
})

const newSort = () => {
  const result = startMailSort(db, { source: 'dashboard', host: 'claude', now: new Date() })
  if (!('started' in result)) throw new Error('a sort is already in flight')
  return result.started.id
}

const stored = () => db.prepare('SELECT * FROM mail_threads ORDER BY thread_id').all()

const untouched = (thread_id: string, latest_message_id: string, reason = 'not_job_mail'): MailThreadVerdict =>
  ({ thread_id, latest_message_id, result: 'untouched', reason, body_read: true })

const migration = (name: string) => MIGRATIONS.find((candidate) => candidate.name === name)!.sql

const listIn = (sql: string, pattern: string) => {
  const match = new RegExp(`${pattern} IN \\(([^)]*)\\)`).exec(sql)
  return [...match![1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
}

test('migrations 032 and 033 hold the exported reason, result and kept sets and no column for email text', () => {
  const sql = migration('032_needs_you_mail.sql')
  expect(listIn(sql, 'reason')).toEqual([...MAIL_THREAD_REASONS])
  expect(listIn(sql, 'result')).toEqual([...MAIL_THREAD_RESULTS])
  const columns = (db.prepare('PRAGMA table_info(mail_threads)').all() as { name: string }[]).map((row) => row.name)
  expect(columns).toEqual([
    'thread_id', 'latest_message_id', 'result', 'reason', 'body_read', 'sort_id', 'checked_at', 'account',
    'application_id', 'event_id', 'company', 'handled_at', 'untouched_sort_id',
  ])
})

test('every result but untouched has a Job Duck label, and exactly interviews, assessments, offers and recruiters are kept', () => {
  expect<string[]>([...MAIL_THREAD_RESULTS]).toEqual([...Object.keys(MAIL_THREAD_KINDS), 'untouched'])
  expect(KEPT_MAIL_KINDS).toEqual(['interviews', 'assessments', 'offers', 'recruiters'])
  for (const kind of Object.values(MAIL_THREAD_KINDS)) expect(kind.label).toStartWith('Job Duck/')
})

test('migration 032 keeps the applications and rejections threads recorded before it and drops the untouched ones', () => {
  const fresh = sandbox()
  try {
    mkdirSync(fresh.home, { recursive: true })
    const old = openDb(dbPath(fresh.home))
    migrate(old, loadMigrations().filter((m) => m.version <= 31))
    const insert = old.prepare(`INSERT INTO mail_threads (thread_id, latest_message_id, result, reason, body_read, checked_at, account)
        VALUES (?, 'm-1', ?, ?, 1, '2026-12-01T00:00:00.000Z', 'you@example.com')`)
    insert.run('t-applied', 'applications', null)
    insert.run('t-rejected', 'rejections', null)
    insert.run('t-invite', 'untouched', 'not_certain')
    insert.run('t-alert', 'untouched', 'not_job_mail')
    old.close()
    const upgraded = migratedDb(fresh.home)
    const row = (thread_id: string, result: string) => ({
      thread_id, latest_message_id: 'm-1', result, reason: null, body_read: 1, sort_id: null,
      checked_at: '2026-12-01T00:00:00.000Z', account: 'you@example.com', application_id: null, event_id: null, company: null,
      handled_at: null, untouched_sort_id: null,
    })
    expect(upgraded.prepare('SELECT * FROM mail_threads ORDER BY thread_id').all())
      .toEqual([row('t-applied', 'applications'), row('t-rejected', 'rejections')])
    expect(threadsToRead(upgraded, [{ thread_id: 't-invite', latest_message_id: 'm-1' }]))
      .toEqual([{ thread_id: 't-invite', latest_message_id: 'm-1', previous_result: null }])
    upgraded.close()
  } finally {
    fresh.cleanup()
  }
})

test('the table refuses a moved row without a read body or with a reason, and an untouched row without one', () => {
  const insert = (result: string, reason: string | null, bodyRead: number) => () => db.prepare(`INSERT INTO mail_threads
      (thread_id, latest_message_id, result, reason, body_read, checked_at) VALUES ('t', 'm', ?, ?, ?, 'now')`)
    .run(result, reason, bodyRead)
  expect(insert('applications', null, 0)).toThrow()
  expect(insert('rejections', 'not_certain', 1)).toThrow()
  expect(insert('untouched', null, 1)).toThrow()
  expect(insert('untouched', 'spam', 1)).toThrow()
  expect(insert('untouched', 'body_not_read', 0)).not.toThrow()
})

test('threadsToRead returns unknown threads and known ones whose newest message changed', () => {
  recordMailThreads(db, null, [untouched('t-same', 'm-1'), untouched('t-changed', 'm-1')])
  const page = [
    { thread_id: 't-new', latest_message_id: 'm-9' },
    { thread_id: 't-same', latest_message_id: 'm-1' },
    { thread_id: 't-changed', latest_message_id: 'm-2' },
  ]
  expect(threadsToRead(db, page)).toEqual([
    { ...page[0]!, previous_result: null },
    { ...page[2]!, previous_result: 'untouched' },
  ])
  expect(threadsToRead(db, [])).toEqual([])
})

test('threadsToRead returns an unchanged thread left untouched with a retryable reason, and no other', () => {
  recordMailThreads(db, null, [
    untouched('t-unread', 'm-1', 'body_not_read'),
    untouched('t-nonjob', 'm-1', 'not_job_mail'),
    { thread_id: 't-moved', latest_message_id: 'm-1', result: 'rejections', body_read: true },
  ])
  const page = ['t-unread', 't-nonjob', 't-moved'].map((thread_id) => ({ thread_id, latest_message_id: 'm-1' }))
  expect(threadsToRead(db, page)).toEqual([{ ...page[0]!, previous_result: 'untouched' }])
})

test('the retryable reasons are a subset of the mail thread reasons', () => {
  for (const reason of RETRY_REASONS) expect(MAIL_THREAD_REASONS).toContain(reason)
})

test('recordMailThreads upserts the latest verdict in place', () => {
  const first = newSort()
  expect(recordMailThreads(db, first, [untouched('t-1', 'm-1', 'not_certain')], new Date('2026-12-01T00:00:00Z'))).toBe(1)
  expect(recordMailThreads(db, null, [
    { thread_id: 't-1', latest_message_id: 'm-2', result: 'rejections', body_read: true },
  ], new Date('2026-12-02T00:00:00Z'), 'you@example.com')).toBe(1)
  expect(stored()).toEqual([{
    thread_id: 't-1', latest_message_id: 'm-2', result: 'rejections', reason: null, body_read: 1, sort_id: null,
    checked_at: '2026-12-02T00:00:00.000Z', account: 'you@example.com', application_id: null, event_id: null, company: null,
    handled_at: null, untouched_sort_id: null,
  }])
})

test('recordMailThreads refuses the whole call for a moved thread whose body was not read', () => {
  expect(() => recordMailThreads(db, null, [
    untouched('t-ok', 'm-1'),
    { thread_id: 't-bad', latest_message_id: 'm-1', result: 'applications', body_read: false },
  ])).toThrow('thread 1 (t-bad): a thread moved to applications needs body_read true')
  expect(stored()).toEqual([])
})

test('recordMailThreads refuses an unknown reason, a reason on a moved thread and an untouched thread without one', () => {
  expect(() => recordMailThreads(db, null, [untouched('t', 'm', 'looks_spammy')]))
    .toThrow("reason 'looks_spammy' is not one of")
  expect(() => recordMailThreads(db, null, [
    { thread_id: 't', latest_message_id: 'm', result: 'rejections', reason: 'not_certain', body_read: true },
  ])).toThrow('takes no reason')
  expect(() => recordMailThreads(db, null, [
    { thread_id: 't', latest_message_id: 'm', result: 'untouched', body_read: false },
  ])).toThrow('an untouched thread needs a reason')
  expect(() => recordMailThreads(db, 999, [untouched('t', 'm')])).toThrow('mail sort 999 not found')
  expect(stored()).toEqual([])
})

test('countThreadsForSort counts each result for one sort only', () => {
  const sort = newSort()
  recordMailThreads(db, sort, [
    { thread_id: 'a-1', latest_message_id: 'm', result: 'applications', body_read: true },
    { thread_id: 'a-2', latest_message_id: 'm', result: 'applications', body_read: true },
    untouched('u-1', 'm', 'body_not_read'),
  ])
  recordMailThreads(db, null, [{ thread_id: 'r-1', latest_message_id: 'm', result: 'rejections', body_read: true }])
  expect(countThreadsForSort(db, sort)).toEqual(sortCounts({ applications: 2, rejections: 0, untouched: 1 }))
  expect(countThreadsForSort(db, sort + 1)).toEqual(sortCounts({ applications: 0, rejections: 0, untouched: 0 }))
})

const seedApplication = (n: number, company = 'Acme') => {
  const posting = upsertPosting(db, { source: 'manual', url: `https://jobs.example.com/${n}`, title: 'Engineer', company })
  return createApplication(db, { postingId: posting.id, status: 'applied' })
}

const kept = (thread_id: string, result: MailThreadVerdict['result'], extra: Partial<MailThreadVerdict> = {}): MailThreadVerdict =>
  ({ thread_id, latest_message_id: 'm-1', result, body_read: true, ...extra })

test('a kept thread needs a read body and no reason, like a moved one', () => {
  expect(() => recordMailThreads(db, null, [kept('t-1', 'offers', { body_read: false })])).toThrow('needs body_read true')
  expect(() => recordMailThreads(db, null, [kept('t-1', 'recruiters', { reason: 'not_certain' })])).toThrow('takes no reason')
  expect(stored()).toEqual([])
})

test('countThreadsForSort counts the kept results', () => {
  const sort = newSort()
  recordMailThreads(db, sort, [kept('i-1', 'interviews'), kept('i-2', 'interviews'), kept('o-1', 'offers')])
  expect(countThreadsForSort(db, sort)).toMatchObject({ interviews: 2, offers: 1, assessments: 0, recruiters: 0, untouched: 0 })
})

test('listNeedsYou lists unhandled kept threads newest first with their application, round and company', () => {
  const acme = seedApplication(1, 'Acme')
  const round = addStage(db, acme.id, { kind: 'interviewing', stageType: 'technical', scheduledAt: '2026-12-16T17:00:00Z' }).stage
  recordMailThreads(db, null, [kept('t-old', 'recruiters', { company: 'Globex' })], new Date('2026-12-01T00:00:00Z'), 'you@example.com')
  recordMailThreads(db, null, [
    kept('t-new', 'interviews', { application_id: acme.id, event_id: round.id, company: 'Acme Corp' }),
    kept('t-moved', 'rejections'),
    { ...kept('t-skip', 'untouched'), reason: 'user_last' },
  ], new Date('2026-12-02T00:00:00Z'), 'you@example.com')
  expect(listNeedsYou(db)).toEqual([
    {
      thread_id: 't-new', kind: 'interviews', label: 'Job Duck/Interviews', account: 'you@example.com',
      checked_at: '2026-12-02T00:00:00.000Z', company: 'Acme',
      application: { id: acme.id, company: 'Acme', title: 'Engineer' },
      round: { id: round.id, stage_type: 'technical', scheduled_at: '2026-12-16T17:00:00Z' },
    },
    {
      thread_id: 't-old', kind: 'recruiters', label: 'Job Duck/Recruiters', account: 'you@example.com',
      checked_at: '2026-12-01T00:00:00.000Z', company: 'Globex', application: null, round: null,
    },
  ])
})

test('a handled thread leaves Needs You until a newer message arrives, and a user_last verdict removes it', () => {
  recordMailThreads(db, null, [kept('t-1', 'interviews'), kept('t-2', 'offers')])
  expect(markNeedsYouHandled(db, 't-1', new Date('2026-12-03T00:00:00Z'))).toBe(true)
  expect(listNeedsYou(db).map((thread) => thread.thread_id)).toEqual(['t-2'])

  recordMailThreads(db, null, [kept('t-1', 'interviews')])
  expect(listNeedsYou(db).map((thread) => thread.thread_id)).toEqual(['t-2'])
  recordMailThreads(db, null, [kept('t-1', 'interviews', { latest_message_id: 'm-2' })])
  expect(listNeedsYou(db).map((thread) => thread.thread_id).sort()).toEqual(['t-1', 't-2'])

  recordMailThreads(db, null, [{ thread_id: 't-2', latest_message_id: 'm-2', result: 'untouched', reason: 'user_last', body_read: true }])
  expect(listNeedsYou(db).map((thread) => thread.thread_id)).toEqual(['t-1'])
})

test('a kept thread stays on Needs You when a newer message is left untouched for a reason other than user_last', () => {
  const acme = seedApplication(1, 'Acme')
  recordMailThreads(db, null, [kept('t-1', 'interviews', { application_id: acme.id, company: 'Acme' })],
    new Date('2026-12-01T00:00:00Z'), 'you@example.com')
  const before = listNeedsYou(db)
  recordMailThreads(db, null, [untouched('t-1', 'm-2', 'not_certain')], new Date('2026-12-02T00:00:00Z'), 'work@example.com')
  expect(listNeedsYou(db)).toEqual([{ ...before[0]!, checked_at: '2026-12-02T00:00:00.000Z', account: 'work@example.com' }])
  expect(threadsToRead(db, [{ thread_id: 't-1', latest_message_id: 'm-2' }])).toEqual([])
  expect(threadsToRead(db, [{ thread_id: 't-1', latest_message_id: 'm-3' }]))
    .toEqual([{ thread_id: 't-1', latest_message_id: 'm-3', previous_result: 'interviews' }])
})

test('an untouched advance on a kept thread keeps its account unless the verdict names a new one', () => {
  recordMailThreads(db, null, [kept('t-1', 'interviews')], new Date('2026-12-01T00:00:00Z'), 'you@example.com')
  const accountOf = () => listNeedsYou(db)[0]!.account

  recordMailThreads(db, null, [untouched('t-1', 'm-2', 'not_certain')], new Date('2026-12-02T00:00:00Z'))
  expect(accountOf()).toBe('you@example.com')

  recordMailThreads(db, null, [untouched('t-1', 'm-3', 'not_certain')], new Date('2026-12-03T00:00:00Z'), '  ')
  expect(accountOf()).toBe('you@example.com')

  recordMailThreads(db, null, [untouched('t-1', 'm-4', 'not_certain')], new Date('2026-12-04T00:00:00Z'), 'work@example.com')
  expect(accountOf()).toBe('work@example.com')
})

test('a handled kept thread stays handled when a newer message is left untouched as not job mail', () => {
  recordMailThreads(db, null, [kept('t-1', 'offers')])
  markNeedsYouHandled(db, 't-1', new Date('2026-12-03T00:00:00Z'))
  recordMailThreads(db, null, [untouched('t-1', 'm-2', 'not_job_mail')])
  expect(listNeedsYou(db)).toEqual([])
  expect(db.prepare('SELECT result, latest_message_id, handled_at FROM mail_threads').get())
    .toEqual({ result: 'offers', latest_message_id: 'm-2', handled_at: '2026-12-03T00:00:00.000Z' })
})

test('a kept thread whose newer message was not read stays kept and is offered again for that message', () => {
  recordMailThreads(db, null, [kept('t-1', 'recruiters')])
  recordMailThreads(db, null, [{ ...untouched('t-1', 'm-2', 'body_not_read'), body_read: false }])
  expect(listNeedsYou(db).map((thread) => thread.thread_id)).toEqual(['t-1'])
  expect(threadsToRead(db, [{ thread_id: 't-1', latest_message_id: 'm-2' }]))
    .toEqual([{ thread_id: 't-1', latest_message_id: 'm-2', previous_result: 'recruiters' }])
})

test('a kept thread leaves Needs You when the user sent its newer message', () => {
  recordMailThreads(db, null, [kept('t-1', 'interviews')])
  recordMailThreads(db, null, [untouched('t-1', 'm-2', 'user_last')])
  expect(listNeedsYou(db)).toEqual([])
  expect(db.prepare('SELECT result, reason, latest_message_id FROM mail_threads').get())
    .toEqual({ result: 'untouched', reason: 'user_last', latest_message_id: 'm-2' })
})

test('markNeedsYouHandled is false for an unknown or non-kept thread', () => {
  recordMailThreads(db, null, [kept('t-1', 'applications')])
  expect(markNeedsYouHandled(db, 't-1')).toBe(false)
  expect(markNeedsYouHandled(db, 'missing')).toBe(false)
})

test('deleting the matched round keeps the thread, unlinked from the round', () => {
  const acme = seedApplication(1)
  const round = addStage(db, acme.id, { kind: 'interviewing', stageType: 'technical' }).stage
  recordMailThreads(db, null, [kept('t-1', 'interviews', { application_id: acme.id, event_id: round.id })])
  db.prepare('DELETE FROM application_events WHERE id = ?').run(round.id)
  expect(listNeedsYou(db)[0]).toMatchObject({ thread_id: 't-1', application: { id: acme.id }, round: null })
  expect(db.prepare('SELECT event_id FROM mail_threads').get()).toEqual({ event_id: null })
})

test("an older build's upsert, which never clears the new columns, succeeds on a 032 store holding a kept row", () => {
  const acme = seedApplication(1)
  recordMailThreads(db, null, [kept('t-1', 'interviews', { application_id: acme.id, company: 'Acme' })])
  markNeedsYouHandled(db, 't-1', new Date('2026-12-03T00:00:00Z'))
  const olderUpsert = db.prepare(`INSERT INTO mail_threads
      (thread_id, latest_message_id, result, reason, body_read, sort_id, checked_at, account)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (thread_id) DO UPDATE SET latest_message_id = excluded.latest_message_id,
        result = excluded.result, reason = excluded.reason, body_read = excluded.body_read,
        sort_id = excluded.sort_id, checked_at = excluded.checked_at, account = excluded.account`)
  for (const [result, reason] of [['applications', null], ['rejections', null], ['untouched', 'not_certain']] as const) {
    expect(() => olderUpsert.run('t-1', `m-${result}`, result, reason, 1, null, '2026-12-04T00:00:00.000Z', null)).not.toThrow()
    expect(db.prepare('SELECT result FROM mail_threads WHERE thread_id = ?').get('t-1')).toEqual({ result })
  }
  expect(listNeedsYou(db)).toEqual([])
})

test('recordMailThreads clears application_id, event_id, company and handled_at when it writes a non-kept result', () => {
  const acme = seedApplication(1)
  const round = addStage(db, acme.id, { kind: 'interviewing', stageType: 'technical' }).stage
  for (const verdict of [kept('t-1', 'rejections', { latest_message_id: 'm-2' }), untouched('t-1', 'm-3', 'user_last')]) {
    recordMailThreads(db, null, [kept('t-1', 'interviews', { application_id: acme.id, event_id: round.id, company: 'Acme' })])
    markNeedsYouHandled(db, 't-1', new Date('2026-12-03T00:00:00Z'))
    recordMailThreads(db, null, [verdict])
    expect(db.prepare('SELECT result, application_id, event_id, company, handled_at FROM mail_threads').get())
      .toEqual({ result: verdict.result, application_id: null, event_id: null, company: null, handled_at: null })
  }
})

test('a sort counts each thread once by the verdict it recorded last, a kept row it left untouched as untouched', () => {
  const earlier = newSort()
  recordMailThreads(db, earlier, [kept('t-1', 'offers')])
  finishMailSort(db, earlier, { finishedAt: new Date().toISOString(), outcome: { outcome: 'sorted', ...sortCounts({ offers: 1 }) } })
  const sort = newSort()
  recordMailThreads(db, sort, [kept('t-2', 'recruiters'), untouched('t-1', 'm-2', 'not_certain')])
  recordMailThreads(db, sort, [untouched('t-2', 'm-3', 'not_certain')])
  expect(countThreadsForSort(db, sort)).toEqual(sortCounts({ untouched: 2 }))
  expect(countThreadsForSort(db, earlier)).toEqual(sortCounts({ offers: 1 }))
  recordMailThreads(db, sort, [kept('t-2', 'interviews', { latest_message_id: 'm-4' })])
  expect(countThreadsForSort(db, sort)).toEqual(sortCounts({ interviews: 1, untouched: 1 }))
  expect(listNeedsYou(db).map((thread) => thread.kind).sort()).toEqual(['interviews', 'offers'])
})
