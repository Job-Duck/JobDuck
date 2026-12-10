import { afterEach, beforeEach, expect, test } from 'bun:test'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import type { Db } from '../src/engine/db/client'
import {
  type ApplicationStatus, checkPostingApplication, createApplication, getApplication, getLiveApplicationForPosting,
  listApplications, listEvents, listPostingsPage, listPostingsWithApplications, REOPENING_STATUSES, reapplyState, setStatus,
} from '../src/engine/db/applications'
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

const posting = () => upsertPosting(db, {
  source: 'manual', url: 'https://www.acme.com/jobs/1/', title: 'AI Engineer', company: 'Acme', location: 'Remote',
})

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

test('a posting has at most one open application', () => {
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
  expect(check(90)).toEqual({ kind: 'reapply', previous: closed })
  expect(check(91)).toEqual({ kind: 'reapply', previous: closed })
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

test('a reapplication is a new row linked to the closed one, which keeps its row and events; the posting shows the newest', () => {
  const closed = closedApplication('deny_by_employer')
  const events = listEvents(db, closed.id)
  const again = createApplication(db, { postingId: closed.posting_id, status: 'applied', reappliedFrom: closed.id })
  expect(again).toMatchObject({ posting_id: closed.posting_id, status: 'applied', reapplied_from: closed.id })
  expect(closed.reapplied_from).toBeNull()
  expect(getApplication(db, closed.id)).toEqual(closed)
  expect(listEvents(db, closed.id)).toEqual(events)
  expect(getLiveApplicationForPosting(db, closed.posting_id)?.id).toBe(again.id)
  expect(listPostingsWithApplications(db).map((row) => [row.id, row.application_id])).toEqual([[closed.posting_id, again.id]])
  expect(() => createApplication(db, { postingId: closed.posting_id })).toThrow()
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

const seedPostings = (count: number) => {
  const base = Date.parse('2026-01-01T00:00:00.000Z')
  for (let i = 0; i < count; i++) {
    const id = upsertPosting(db, {
      source: 'manual', url: `https://jobs.example.com/${i}`, title: `Engineer ${i}`, company: 'Acme',
      posted_at: new Date(base + i * 60_000).toISOString(),
    }).id
    if (i % 2 === 0) createApplication(db, { postingId: id, status: 'applied' })
  }
}

test('listPostingsPage counts every posting and reaches the oldest past 500', () => {
  seedPostings(520)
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
  seedPostings(520)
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
  seedPostings(520)
  const page = listPostingsPage(db, { limit: 1000 })
  expect(page.limit).toBe(200)
  expect(page.postings).toHaveLength(200)
})
