import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import type { Db } from '../src/engine/db/client'
import { countAppliedToday, createApplication, getApplication, setStatus } from '../src/engine/db/applications'
import { upsertPosting } from '../src/engine/db/postings'
import {
  CHECK_SUBMISSION, NOT_SUBMITTED_REASON, PENDING_REASON_LABELS, pendingReasonText,
} from '../src/engine/applications/pending-reasons'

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

const NOW = new Date(2026, 5, 15, 9, 0)
const atLocal = (day: number, hour: number) => new Date(2026, 5, day, hour, 30).toISOString()
const posting = (n: number) => upsertPosting(db, { source: 'manual', url: `https://acme.com/jobs/${n}`, title: 'AI Engineer', company: 'Acme' })

describe('applied today', () => {
  test('counts by applied_at in local time, so one applied yesterday and edited today is not counted', () => {
    const yesterday = createApplication(db, { postingId: posting(1).id, status: 'applied', appliedAt: atLocal(14, 23) })
    setStatus(db, yesterday.id, 'interviewing')
    const edited = getApplication(db, yesterday.id)!
    expect(edited.applied_at).toBe(atLocal(14, 23))
    expect(edited.updated_at > atLocal(15, 0)).toBe(true)
    createApplication(db, { postingId: posting(2).id, status: 'applied', appliedAt: atLocal(15, 0) })
    createApplication(db, { postingId: posting(3).id, status: 'saved' })
    expect(countAppliedToday(db, NOW)).toBe(1)
  })

  test('a date-only applied_at counts on its own date, and a deleted application never counts', () => {
    createApplication(db, { postingId: posting(1).id, status: 'applied', appliedAt: '2026-06-15' })
    const gone = createApplication(db, { postingId: posting(2).id, status: 'applied', appliedAt: atLocal(15, 8) })
    db.prepare('UPDATE applications SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), gone.id)
    expect(countAppliedToday(db, NOW)).toBe(1)
  })

  test('a status change to applied sets applied_at only when it is empty', () => {
    const app = createApplication(db, { postingId: posting(1).id, status: 'pending', pendingReason: CHECK_SUBMISSION })
    expect(app.applied_at).toBeNull()
    expect(setStatus(db, app.id, 'applied', { occurredAt: '2026-06-15' }).applied_at).toBe('2026-06-15')
    expect(setStatus(db, app.id, 'interviewing').applied_at).toBe('2026-06-15')
  })
})

describe('check_submission', () => {
  test('is a pending reason labelled Check Submission', () => {
    expect(PENDING_REASON_LABELS[CHECK_SUBMISSION]).toBe('Check Submission')
    expect(pendingReasonText(CHECK_SUBMISSION)).toBe('Check Submission')
    expect(pendingReasonText('Needs a portfolio link')).toBe('Needs a portfolio link')
  })

  test('Not Submitted keeps it pending with a new reason, and Mark Applied applies it', () => {
    const app = createApplication(db, { postingId: posting(1).id, status: 'pending', pendingReason: CHECK_SUBMISSION })
    expect(app).toMatchObject({ status: 'pending', pending_reason: CHECK_SUBMISSION })
    const retry = setStatus(db, app.id, 'pending', { pendingReason: NOT_SUBMITTED_REASON, source: 'user' })
    expect(retry).toMatchObject({ status: 'pending', pending_reason: NOT_SUBMITTED_REASON, applied_at: null })
    const applied = setStatus(db, app.id, 'applied', { source: 'user' })
    expect(applied.status).toBe('applied')
    expect(applied.pending_reason).toBeNull()
  })
})
