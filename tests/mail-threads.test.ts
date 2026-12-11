import { afterEach, beforeEach, expect, test } from 'bun:test'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import type { Db } from '../src/engine/db/client'
import { MIGRATIONS } from '../src/engine/common/assets'
import { startMailSort } from '../src/engine/db/mail-sorts'
import {
  countThreadsForSort, MAIL_THREAD_REASONS, MAIL_THREAD_RESULTS, type MailThreadVerdict, recordMailThreads, RETRY_REASONS, threadsToRead,
} from '../src/engine/db/mail-threads'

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

const migration025 = () => MIGRATIONS.find((migration) => migration.name === '025_mail_threads.sql')!.sql

test('migration 025 holds the exported reason and result sets and no column for email text', () => {
  const sql = migration025()
  const listIn = (column: string) => {
    const match = new RegExp(`${column} IN \\(([^)]*)\\)`).exec(sql)
    return [...match![1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
  }
  expect(listIn('reason')).toEqual([...MAIL_THREAD_REASONS])
  expect(listIn('result')).toEqual([...MAIL_THREAD_RESULTS])
  const columns = (db.prepare('PRAGMA table_info(mail_threads)').all() as { name: string }[]).map((row) => row.name)
  expect(columns).toEqual(['thread_id', 'latest_message_id', 'result', 'reason', 'body_read', 'sort_id', 'checked_at', 'account'])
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
  expect(threadsToRead(db, page)).toEqual([page[0]!, page[2]!])
  expect(threadsToRead(db, [])).toEqual([])
})

test('threadsToRead returns an unchanged thread left untouched with a retryable reason, and no other', () => {
  recordMailThreads(db, null, [
    untouched('t-unread', 'm-1', 'body_not_read'),
    untouched('t-nonjob', 'm-1', 'not_job_mail'),
    { thread_id: 't-moved', latest_message_id: 'm-1', result: 'rejections', body_read: true },
  ])
  const page = ['t-unread', 't-nonjob', 't-moved'].map((thread_id) => ({ thread_id, latest_message_id: 'm-1' }))
  expect(threadsToRead(db, page)).toEqual([page[0]!])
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
    checked_at: '2026-12-02T00:00:00.000Z', account: 'you@example.com',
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
  expect(countThreadsForSort(db, sort)).toEqual({ applications: 2, rejections: 0, untouched: 1 })
  expect(countThreadsForSort(db, sort + 1)).toEqual({ applications: 0, rejections: 0, untouched: 0 })
})
