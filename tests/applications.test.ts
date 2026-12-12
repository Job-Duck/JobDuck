import { afterEach, beforeEach, expect, test } from 'bun:test'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { seedApplication, seedPosting, seedPostings } from './fixtures/seed'
import type { Db } from '../src/engine/db/client'
import {
  type ApplicationStatus, checkPostingApplication, countAppliedToday, countOpenApplicationsByCompanyTitle, createApplication, getApplication, getLiveApplicationForPosting,
  listApplications, listEvents, listPostingsPage, listPostingsWithApplications, REOPENING_STATUSES, reapplyState,
  reopenApplication, setStatus, softDeleteApplication, updateApplicationFields,
} from '../src/engine/db/applications'
import { createCv } from '../src/engine/db/cvs'
import { resolvePending } from '../src/engine/applications/pending'
import { findPostingByUrl, upsertPosting } from '../src/engine/db/postings'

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

const posting = () => seedPosting(db, { url: 'https://www.acme.com/jobs/1/', title: 'AI Engineer', location: 'Remote' })

test('upsertPosting dedupes on url_key, keeps known fields and replaces them only from an equal or higher source', () => {
  const first = posting()
  const second = upsertPosting(db, { source: 'agent', url: 'http://acme.com/jobs/1', title: 'AI Engineer II', company: 'Acme' })
  expect(second.id).toBe(first.id)
  expect(second.title).toBe('AI Engineer')
  expect(second.location).toBe('Remote')
  expect(upsertPosting(db, { source: 'manual', url: 'https://acme.com/jobs/1', title: 'AI Engineer II', company: 'Acme' }).title)
    .toBe('AI Engineer II')
  expect(findPostingByUrl(db, 'acme.com/jobs/1?utm=x')?.id).toBe(first.id)
  expect(findPostingByUrl(db, 'https://acme.com/jobs/2')).toBeUndefined()
})

test('createApplication starts as saved and moves to the requested status with a second event', () => {
  const app = createApplication(db, { postingId: posting().id, status: 'applied', note: 'via agent' })
  expect(app.status).toBe('applied')
  expect(app.note).toBe('via agent')
  expect(app.applied_at).not.toBeNull()
  expect(app.closed_at).toBeNull()
  expect(listEvents(db, app.id).map(({ from_status, to_status, source, note }) => ({ from_status, to_status, source, note })))
    .toEqual([
      { from_status: null, to_status: 'saved', source: 'agent', note: null },
      { from_status: 'saved', to_status: 'applied', source: 'agent', note: 'via agent' },
    ])

  const saved = createApplication(db, {
    postingId: upsertPosting(db, { source: 'manual', url: 'https://acme.com/jobs/2', title: 'PM', company: 'Acme' }).id,
    note: 'shortlisted', appliedAt: '2026-01-02T03:04:05.000Z',
  })
  expect(saved).toMatchObject({ status: 'saved', applied_at: null, pending_reason: null, note: 'shortlisted' })
  expect(listEvents(db, saved.id).map((event) => [event.from_status, event.to_status, event.note]))
    .toEqual([[null, 'saved', 'shortlisted']])

  const closed = createApplication(db, {
    postingId: upsertPosting(db, { source: 'manual', url: 'https://acme.com/jobs/3', title: 'QA', company: 'Acme' }).id,
    status: 'no_response', source: 'user',
  })
  expect(closed).toMatchObject({ status: 'no_response', closed_by: 'user' })
  expect(closed.closed_at).not.toBeNull()
})

test('a posting has at most one application that is not deleted', () => {
  const { id } = posting()
  const app = createApplication(db, { postingId: id })
  expect(() => createApplication(db, { postingId: id })).toThrow()
  expect(listEvents(db, app.id)).toHaveLength(1)
  db.prepare('UPDATE applications SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), app.id)
  expect(createApplication(db, { postingId: id }).id).not.toBe(app.id)
})

const CLOSED_ON = '2026-01-01'
const REAPPLY_AFTER_DAYS = 90
const daysAfterClose = (days: number) => new Date(2026, 0, 1 + days, 12)
const OPEN_STATUSES: ApplicationStatus[] = ['saved', 'pending', 'applied', 'interviewing', 'offered']

const closedApplication = (status: ApplicationStatus) => {
  const app = createApplication(db, { postingId: posting().id, status: 'applied' })
  return setStatus(db, app.id, status, { occurredAt: CLOSED_ON })
}

test('a role closed as deny_by_employer is blocked 89 days after it closed and free at 90 and 91', () => {
  const closed = closedApplication('deny_by_employer')
  const check = (days: number) => checkPostingApplication(db, closed.posting_id, REAPPLY_AFTER_DAYS, daysAfterClose(days))
  expect(check(89)).toEqual({ kind: 'blocked', existing: closed, reapply: { can_reapply: false, reapply_after: '2026-04-01' } })
  expect(check(90)).toEqual({ kind: 'reopen', closed })
  expect(check(91)).toEqual({ kind: 'reopen', closed })
})

test('deny_by_candidate and no_response reopen the same way, measured from the closing event', () => {
  for (const status of REOPENING_STATUSES) {
    db.prepare('DELETE FROM application_events').run()
    db.prepare('DELETE FROM applications').run()
    const closed = closedApplication(status)
    expect(reapplyState(db, closed, REAPPLY_AFTER_DAYS, daysAfterClose(89))).toEqual({ can_reapply: false, reapply_after: '2026-04-01' })
    expect(reapplyState(db, closed, REAPPLY_AFTER_DAYS, daysAfterClose(91))).toEqual({ can_reapply: true, reapply_after: null })
  }
})

test('a window of 0 days frees a closed role the day it closed', () => {
  const closed = closedApplication('no_response')
  expect(reapplyState(db, closed, 0, daysAfterClose(0))).toEqual({ can_reapply: true, reapply_after: null })
})

test('accepted never frees its posting and an open application always blocks', () => {
  const accepted = closedApplication('accepted')
  expect(checkPostingApplication(db, accepted.posting_id, REAPPLY_AFTER_DAYS, daysAfterClose(10_000)))
    .toEqual({ kind: 'blocked', existing: accepted, reapply: { can_reapply: false, reapply_after: null } })
  for (const status of OPEN_STATUSES) {
    db.prepare('DELETE FROM application_events').run()
    db.prepare('DELETE FROM applications').run()
    const open = createApplication(db, { postingId: posting().id, status, pendingReason: status === 'pending' ? 'needs a code' : undefined })
    expect(checkPostingApplication(db, open.posting_id, 0, daysAfterClose(10_000)))
      .toEqual({ kind: 'blocked', existing: open, reapply: { can_reapply: false } })
  }
})

const submittedApplication = () => {
  const app = createApplication(db, { postingId: posting().id, status: 'applied', appliedAt: '2025-12-01T10:00:00.000Z' })
  const cv = createCv(db, { kind: 'tailored', label: 'Acme', parts: [], file: { path: 'cv/acme.md', sha256: 'a'.repeat(64) } }).cv
  updateApplicationFields(db, app.id, {
    cv_id: cv.id, match_score: 80, applied_via: 'ats', confirmation_url: 'https://acme.com/confirm/1', confirmation_ref: 'R-1',
  })
  return setStatus(db, app.id, 'deny_by_employer', { occurredAt: CLOSED_ON, source: 'user' })
}

test('a reapply after the window reopens the same application with a fresh attempt and one event keeping the last one', () => {
  const closed = submittedApplication()
  const events = listEvents(db, closed.id)
  const reopened = reopenApplication(db, closed.id, {
    status: 'applied', appliedAt: '2026-04-05', source: 'agent', reapplyAfterDays: REAPPLY_AFTER_DAYS, now: daysAfterClose(91),
  })
  expect(reopened).toMatchObject({
    id: closed.id, posting_id: closed.posting_id, status: 'applied', applied_at: '2026-04-05', closed_at: null, closed_by: null,
    pending_reason: null, match_score: null, applied_via: null, confirmation_url: null, confirmation_ref: null, reapplied_from: null,
  })
  expect(reopened.cv_id).not.toBe(closed.cv_id)
  const after = listEvents(db, closed.id)
  expect(after.slice(0, -1)).toEqual(events)
  const reapply = after.at(-1)!
  expect(reapply).toMatchObject({ from_status: 'deny_by_employer', to_status: 'applied', source: 'agent', occurred_at: '2026-04-05' })
  expect(JSON.parse(reapply.metadata!)).toMatchObject({
    reapply: true,
    previous: { applied_at: '2025-12-01T10:00:00.000Z', cv_id: closed.cv_id, confirmation_url: 'https://acme.com/confirm/1' },
  })
  expect(db.prepare('SELECT COUNT(*) AS n FROM applications').get()).toEqual({ n: 1 })
  expect(getLiveApplicationForPosting(db, closed.posting_id)?.id).toBe(closed.id)
  expect(listPostingsWithApplications(db).map((row) => [row.id, row.application_id])).toEqual([[closed.posting_id, closed.id]])
  expect(() => createApplication(db, { postingId: closed.posting_id })).toThrow()
})

test('a reapply without an applied date takes applied_at from the injected now', () => {
  const closed = submittedApplication()
  const now = daysAfterClose(91)
  const reopened = reopenApplication(db, closed.id, { status: 'applied', reapplyAfterDays: REAPPLY_AFTER_DAYS, now })
  expect(reopened.applied_at).toBe(now.toISOString())
})

test('a reopened application starts its attempt over: saved or pending, then applied again, closed again', () => {
  const closed = submittedApplication()
  const reopen = { reapplyAfterDays: REAPPLY_AFTER_DAYS, now: daysAfterClose(91) }
  const pending = reopenApplication(db, closed.id, { status: 'pending', pendingReason: 'needs a code', ...reopen })
  expect(pending).toMatchObject({ status: 'pending', pending_reason: 'needs a code', applied_at: null, closed_at: null })
  expect(setStatus(db, closed.id, 'applied').status).toBe('applied')
  expect(setStatus(db, closed.id, 'interviewing').status).toBe('interviewing')
  expect(setStatus(db, closed.id, 'no_response').closed_at).not.toBeNull()
})

test('a reopen is refused inside the window with the reopen date, for an accepted or open application, and for other statuses', () => {
  const closed = submittedApplication()
  const before = { application: getApplication(db, closed.id), events: listEvents(db, closed.id) }
  expect(() => reopenApplication(db, closed.id, { status: 'saved', reapplyAfterDays: REAPPLY_AFTER_DAYS, now: daysAfterClose(89) }))
    .toThrow(`application ${closed.id} on this posting closed as deny_by_employer; the role opens again on 2026-04-01`)
  expect(() => reopenApplication(db, closed.id, { status: 'interviewing', reapplyAfterDays: 0, now: daysAfterClose(91) }))
    .toThrow('a reapply reopens as saved, pending, applied')
  expect({ application: getApplication(db, closed.id), events: listEvents(db, closed.id) }).toEqual(before)

  db.prepare('DELETE FROM application_events').run()
  db.prepare('DELETE FROM applications').run()
  const accepted = closedApplication('accepted')
  expect(() => reopenApplication(db, accepted.id, { status: 'saved', reapplyAfterDays: 0, now: daysAfterClose(10_000) }))
    .toThrow(`application ${accepted.id} is accepted`)
  db.prepare('DELETE FROM application_events').run()
  db.prepare('DELETE FROM applications').run()
  const open = createApplication(db, { postingId: posting().id, status: 'applied' })
  expect(() => reopenApplication(db, open.id, { status: 'saved', reapplyAfterDays: 0, now: daysAfterClose(10_000) }))
    .toThrow(`application ${open.id} is applied`)
})

test('setStatus records events and closes terminal statuses', () => {
  const app = createApplication(db, { postingId: posting().id })
  const interviewing = setStatus(db, app.id, 'interviewing', { source: 'user', metadata: { stage: 'phone_screen' } })
  expect(interviewing.closed_at).toBeNull()
  expect(interviewing.applied_at).not.toBeNull()

  const denied = setStatus(db, app.id, 'deny_by_employer', { source: 'sync', closedBy: 'rejection_sync' })
  expect(denied.status).toBe('deny_by_employer')
  expect(denied.closed_at).not.toBeNull()
  expect(denied.closed_by).toBe('rejection_sync')

  const events = listEvents(db, app.id).map((e) => [e.from_status, e.to_status, e.source])
  expect(events).toEqual([
    [null, 'saved', 'agent'],
    ['saved', 'interviewing', 'user'],
    ['interviewing', 'deny_by_employer', 'sync'],
  ])
  expect(JSON.parse(listEvents(db, app.id)[1]!.metadata ?? '{}')).toEqual({ stage: 'phone_screen' })
})

test('setStatus rejects unknown applications and statuses', () => {
  expect(() => setStatus(db, 999, 'applied')).toThrow('application 999 not found')
  const app = createApplication(db, { postingId: posting().id })
  expect(() => setStatus(db, app.id, 'withdrawn' as never)).toThrow()
  expect(listEvents(db, app.id)).toHaveLength(1)
})

test('listApplications filters by status and since', () => {
  const a = createApplication(db, { postingId: posting().id, status: 'applied' })
  const other = upsertPosting(db, { source: 'manual', url: 'https://beta.io/jobs/9', title: 'MLE', company: 'Beta' })
  const b = createApplication(db, { postingId: other.id })
  expect(listApplications(db).map((x) => x.id).sort()).toEqual([a.id, b.id].sort())
  expect(listApplications(db, { status: 'applied' }).map((x) => x.id)).toEqual([a.id])
  expect(listApplications(db, { status: ['saved', 'applied'] })).toHaveLength(2)
  expect(listApplications(db, { since: '2999-01-01T00:00:00.000Z' })).toEqual([])
})

test('setStatus appends its note to the application note in order and keeps it on the event', () => {
  const app = createApplication(db, { postingId: posting().id, status: 'saved' })
  expect(app.note).toBeNull()
  const applied = setStatus(db, app.id, 'applied', { note: 'Approval: yes' })
  expect(applied.note).toBe('Approval: yes')
  const interviewing = setStatus(db, app.id, 'interviewing', { note: 'phone screen' })
  expect(interviewing.note).toBe('Approval: yes\nphone screen')
  expect(setStatus(db, app.id, 'offered').note).toBe('Approval: yes\nphone screen')
  expect(listEvents(db, app.id).map((event) => event.note)).toEqual([null, 'Approval: yes', 'phone screen', null])

  const withNote = createApplication(db, {
    postingId: upsertPosting(db, { source: 'manual', url: 'https://acme.com/jobs/2', title: 'PM', company: 'Acme' }).id,
    status: 'saved', note: 'full note',
  })
  expect(setStatus(db, withNote.id, 'applied', { note: 'Approval: ok' }).note).toBe('full note\nApproval: ok')
})

test('setStatus repeats saved with a note: keeps the status, appends the note and logs one event', () => {
  const app = createApplication(db, { postingId: posting().id, status: 'saved', note: 'shortlisted' })
  const held = setStatus(db, app.id, 'saved', { note: 'Held: needs sponsorship' })
  expect(held).toMatchObject({ status: 'saved', applied_at: null, note: 'shortlisted\nHeld: needs sponsorship' })
  const events = listEvents(db, app.id)
  expect(events).toHaveLength(2)
  expect(events[1]).toMatchObject({ from_status: 'saved', to_status: 'saved', note: 'Held: needs sponsorship' })
})

test('setStatus repeats pending with a note and replaces the pending_reason', () => {
  const app = createApplication(db, { postingId: posting().id, status: 'pending', pendingReason: 'Answer the visa question.' })
  const held = setStatus(db, app.id, 'pending', { note: 'Site cannot refer the user', pendingReason: 'Apply by email.' })
  expect(held).toMatchObject({ status: 'pending', pending_reason: 'Apply by email.', note: 'Site cannot refer the user' })
  expect(listEvents(db, app.id).at(-1)).toMatchObject({ from_status: 'pending', to_status: 'pending', note: 'Site cannot refer the user' })
})

test('setStatus refuses a saved repeat without a note and any repeat of a submitted status', () => {
  const app = createApplication(db, { postingId: posting().id, status: 'saved' })
  expect(() => setStatus(db, app.id, 'saved')).toThrow(`application ${app.id} is already saved`)
  expect(() => setStatus(db, app.id, 'saved', { note: '  ' })).toThrow(`application ${app.id} is already saved`)
  setStatus(db, app.id, 'applied')
  expect(() => setStatus(db, app.id, 'applied', { note: 'again' })).toThrow(`application ${app.id} is already applied`)
  expect(() => setStatus(db, app.id, 'saved', { note: 'back' })).toThrow('back from applied to saved')
  setStatus(db, app.id, 'interviewing')
  expect(() => setStatus(db, app.id, 'interviewing', { note: 'again' })).toThrow(`application ${app.id} is already interviewing`)
  expect(listEvents(db, app.id)).toHaveLength(3)
})

test('listPostingsPage counts every posting and reaches the oldest past 500', () => {
  seedPostings(db, 520)
  const all = listPostingsWithApplications(db, { limit: 1000 }).map((row) => row.id)
  expect(all).toHaveLength(520)
  const first = listPostingsPage(db)
  expect(first.total).toBe(520)
  expect(first.limit).toBe(50)
  expect(first.offset).toBe(0)
  expect(first.postings.map((row) => row.id)).toEqual(all.slice(0, 50))
  const last = listPostingsPage(db, { offset: 500, limit: 50 })
  expect(last).toMatchObject({ total: 520, limit: 50, offset: 500 })
  expect(last.postings.map((row) => row.id)).toEqual(all.slice(500))
  expect(last.postings).toHaveLength(20)
  expect(listPostingsPage(db, { offset: 520 }).postings).toEqual([])
})

test('listPostingsPage applies a status filter to total and to every page', () => {
  seedPostings(db, 520)
  for (const status of ['not_applied', 'applied'] as const) {
    const expected = listPostingsWithApplications(db, { status, limit: 1000 }).map((row) => row.id)
    expect(expected).toHaveLength(260)
    const seen: number[] = []
    for (let offset = 0; offset < 260; offset += 100) {
      const page = listPostingsPage(db, { status, offset, limit: 100 })
      expect(page.total).toBe(260)
      seen.push(...page.postings.map((row) => row.id))
    }
    expect(seen).toEqual(expected)
  }
  expect(listPostingsPage(db, { status: 'interviewing' })).toMatchObject({ total: 0, postings: [] })
})

test('listPostingsPage caps limit at 200', () => {
  seedPostings(db, 520)
  const page = listPostingsPage(db, { limit: 1000 })
  expect(page.limit).toBe(200)
  expect(page.postings).toHaveLength(200)
})

const pendingApplication = (slug: string) => createApplication(db, {
  postingId: upsertPosting(db, { source: 'manual', url: `https://acme.com/jobs/${slug}`, title: 'Engineer', company: 'Acme' }).id,
  status: 'pending', pendingReason: 'Enter the code emailed to you, then Mark Ready on the dashboard.', pendingBlocker: 'verification',
})

test('closing a pending or saved application one by one leaves applied_at null and the applied-today count unchanged', () => {
  const pending = pendingApplication('pending-one')
  const saved = createApplication(db, { postingId: posting().id })
  const before = countAppliedToday(db)

  expect(setStatus(db, pending.id, 'deny_by_candidate', { source: 'dashboard' }))
    .toMatchObject({ status: 'deny_by_candidate', applied_at: null })
  expect(setStatus(db, saved.id, 'deny_by_candidate', { occurredAt: '2026-01-02' }))
    .toMatchObject({ status: 'deny_by_candidate', applied_at: null })
  expect(getApplication(db, pending.id)?.closed_at).not.toBeNull()
  expect(countAppliedToday(db)).toBe(before)
})

test('closing a group of pending applications leaves applied_at null and the applied-today count unchanged', () => {
  createApplication(db, { postingId: posting().id, status: 'applied' })
  const ids = ['a', 'b', 'c', 'd', 'e'].map((slug) => pendingApplication(slug).id)
  expect(countAppliedToday(db)).toBe(1)

  expect(resolvePending(db, { blocker: 'verification', action: 'close', source: 'dashboard' })).toMatchObject({ changed: 5, ids })
  for (const id of ids) expect(getApplication(db, id)).toMatchObject({ status: 'deny_by_candidate', applied_at: null })
  expect(countAppliedToday(db)).toBe(1)
})

test('a move that means submitted still stamps applied_at, and a later close keeps an existing applied_at', () => {
  const pending = pendingApplication('submitted')
  const applied = setStatus(db, pending.id, 'applied')
  expect(applied.applied_at).not.toBeNull()
  expect(setStatus(db, applied.id, 'deny_by_candidate').applied_at).toBe(applied.applied_at)

  const rejected = setStatus(db, pendingApplication('rejected').id, 'deny_by_employer')
  expect(rejected.applied_at).not.toBeNull()
  expect(setStatus(db, pendingApplication('ghosted').id, 'no_response').applied_at).not.toBeNull()

  const fromApplied = createApplication(db, {
    postingId: upsertPosting(db, { source: 'manual', url: 'https://acme.com/jobs/withdrawn', title: 'PM', company: 'Acme' }).id,
    status: 'applied', appliedAt: '2026-01-02',
  })
  expect(setStatus(db, fromApplied.id, 'deny_by_candidate').applied_at).toBe('2026-01-02')
})

test('countOpenApplicationsByCompanyTitle counts live open matches by company and/or title, case-insensitively', () => {
  expect(countOpenApplicationsByCompanyTitle(db, { company: 'Acme' })).toBe(0)
  seedApplication(db, { url: 'https://acme.example.com/1', title: 'Engineer' })
  expect(countOpenApplicationsByCompanyTitle(db, { company: 'ACME ' })).toBe(1)
  expect(countOpenApplicationsByCompanyTitle(db, { company: 'Acme', title: 'engineer' })).toBe(1)
  seedApplication(db, { url: 'https://acme.example.com/2', title: 'Designer' })
  expect(countOpenApplicationsByCompanyTitle(db, { company: 'Acme' })).toBe(2)
  expect(countOpenApplicationsByCompanyTitle(db, { title: 'Designer' })).toBe(1)
  expect(countOpenApplicationsByCompanyTitle(db, { company: 'Example Corp' })).toBe(0)
})

test('countOpenApplicationsByCompanyTitle leaves out closed and deleted applications', () => {
  const open = seedApplication(db, { url: 'https://acme.example.com/1' })
  const closed = seedApplication(db, { url: 'https://acme.example.com/2' })
  const deleted = seedApplication(db, { url: 'https://acme.example.com/3' })
  setStatus(db, closed.id, 'deny_by_employer')
  softDeleteApplication(db, deleted.id)
  expect(countOpenApplicationsByCompanyTitle(db, { company: 'Acme' })).toBe(1)
  setStatus(db, open.id, 'accepted')
  expect(countOpenApplicationsByCompanyTitle(db, { company: 'Acme' })).toBe(0)
})
