import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync } from 'node:fs'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { type Db, openDb } from '../src/engine/db/client'
import { createApplication } from '../src/engine/db/applications'
import { upsertPosting } from '../src/engine/db/postings'
import { currentVersion, loadMigrations, migrate } from '../src/engine/db/migrate'
import { dbPath } from '../src/engine/common/paths'
import {
  CONTACT_CHANNELS, CONTACT_EVENT_KINDS, CONTACT_EVENT_SOURCES, CONTACT_ROLES, CONTACT_STATUSES, contactsForApplication, getContact,
  listContacts, logContactEvent, markNetworkNoticeShown, NETWORK_NOTICE_KINDS, networkNoticeDue, networkNoticeShownAt, noReplyDue, recordContact, sentToday, setContactStatus,
  TIE_KINDS, updateContact, WARMTH_ORDER,
} from '../src/engine/db/contacts'

let box: Sandbox
let db: Db
let seq = 0
beforeEach(() => {
  box = sandbox()
  db = migratedDb(box.home)
})
afterEach(() => {
  db.close()
  box.cleanup()
})

const application = () => {
  seq += 1
  const posting = upsertPosting(db, { source: 'manual', url: `https://jobs.example.com/${seq}`, title: 'Engineer', company: 'Acme' })
  return createApplication(db, { postingId: posting.id, status: 'applied' })
}

const person = (overrides: Record<string, unknown> = {}) => {
  seq += 1
  return recordContact(db, {
    name: 'Alex Example', role: 'recruiter', company: 'Acme', channel: 'linkedin',
    profile_url: `https://www.linkedin.com/in/example-${seq}`, relevance: 'Hires platform engineers', ...overrides,
  }).contact
}

const localNoon = (dayOffset = 0) => {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() + dayOffset)
  return date
}

test('the enum constants match the schema', () => {
  expect(CONTACT_STATUSES).toEqual(['found', 'drafted', 'requested', 'connected', 'replied', 'referred', 'meeting', 'no_reply', 'declined'])
  expect(CONTACT_ROLES).toEqual(['recruiter', 'hiring_manager', 'founder', 'employee', 'referrer', 'other'])
  expect(CONTACT_CHANNELS).toEqual(['linkedin', 'x', 'email'])
  expect(CONTACT_EVENT_KINDS).toEqual(['found', 'drafted', 'sent', 'connected', 'reply', 'status_change', 'note'])
  const now = new Date().toISOString()
  expect(() => db.prepare(`INSERT INTO contacts (name, role, company, status, created_at, updated_at)
    VALUES ('A', 'ceo', 'Acme', 'found', ?, ?)`).run(now, now)).toThrow()
  expect(() => db.prepare(`INSERT INTO contacts (name, role, company, status, created_at, updated_at)
    VALUES ('A', 'other', 'Acme', 'ghosted', ?, ?)`).run(now, now)).toThrow()
})

test('recordContact saves a found contact with a found event, linked to an application', () => {
  const app = application()
  const { contact, created } = recordContact(db, {
    name: ' Alex Example ', role: 'hiring_manager', title: 'Head of Platform', company: 'Acme', application_id: app.id,
    profile_url: 'https://www.linkedin.com/in/alex-example', email: 'alex@example.com', channel: 'linkedin',
    relevance: 'Leads the team behind the posting',
  })
  expect(created).toBe(true)
  expect(contact).toMatchObject({ name: 'Alex Example', role: 'hiring_manager', status: 'found', application_id: app.id })
  const full = getContact(db, contact.id)!
  expect(full.events.map((event) => [event.kind, event.from_status, event.to_status])).toEqual([['found', null, 'found']])
  expect(contactsForApplication(db, app.id).map((c) => c.id)).toEqual([contact.id])
})

test('recordContact refuses an unknown application and bad input', () => {
  expect(() => recordContact(db, { name: 'A', company: 'Acme', application_id: 9999 })).toThrow('application 9999 not found')
  expect(() => recordContact(db, { name: ' ', company: 'Acme' })).toThrow('name is required')
  expect(() => recordContact(db, { name: 'A', company: '' })).toThrow('company is required')
  expect(() => recordContact(db, { name: 'A', company: 'Acme', role: 'ceo' as never })).toThrow()
  expect(() => recordContact(db, { name: 'A', company: 'Acme', channel: 'fax' as never })).toThrow()
  expect(() => recordContact(db, { name: 'A', company: 'Acme', email: 'not-an-email' })).toThrow('email is invalid')
})

test('the same profile URL or email returns the existing contact instead of a duplicate', () => {
  const first = recordContact(db, {
    name: 'Alex Example', company: 'Acme', profile_url: 'https://www.linkedin.com/in/alex', email: 'Alex@Example.com',
  })
  const byUrl = recordContact(db, { name: 'Alex E.', company: 'Acme Inc', profile_url: 'https://www.linkedin.com/in/alex' })
  const byEmail = recordContact(db, { name: 'Alex', company: 'Acme', email: 'alex@example.com' })
  expect(byUrl).toEqual({ contact: first.contact, created: false })
  expect(byEmail).toEqual({ contact: first.contact, created: false })
  expect(listContacts(db)).toHaveLength(1)
  expect(getContact(db, first.contact.id)!.events).toHaveLength(1)
  const other = recordContact(db, { name: 'Sam Example', company: 'Acme' })
  const again = recordContact(db, { name: 'Sam Example', company: 'Acme' })
  expect(again.created).toBe(true)
  expect(again.contact.id).not.toBe(other.contact.id)
})

test('the unique indexes refuse a duplicate written past the data layer', () => {
  const now = new Date().toISOString()
  person({ email: 'dup@example.com' })
  expect(() => db.prepare(`INSERT INTO contacts (name, company, email, created_at, updated_at)
    VALUES ('B', 'Acme', 'DUP@example.com', ?, ?)`).run(now, now)).toThrow()
})

test('updateContact edits descriptive fields and refuses a duplicate', () => {
  const contact = person()
  const other = person({ email: 'taken@example.com' })
  const updated = updateContact(db, contact.id, { title: 'Recruiter', relevance: null, channel: 'email' })
  expect(updated).toMatchObject({ title: 'Recruiter', relevance: null, channel: 'email', name: contact.name })
  expect(() => updateContact(db, contact.id, { email: 'TAKEN@example.com' })).toThrow(`contact ${other.id} already has`)
  expect(() => updateContact(db, contact.id, { application_id: 4242 })).toThrow('application 4242 not found')
  expect(() => updateContact(db, 9999, { title: 'x' })).toThrow('contact 9999 not found')
})

test('deleting the application keeps the contact with application_id null', () => {
  const app = application()
  const contact = person({ application_id: app.id })
  db.prepare('DELETE FROM applications WHERE id = ?').run(app.id)
  expect(getContact(db, contact.id)).toMatchObject({ id: contact.id, application_id: null })
})

test('deleting a contact deletes its events', () => {
  const contact = person()
  logContactEvent(db, contact.id, { kind: 'note', body: 'Met at a meetup' })
  db.prepare('DELETE FROM contacts WHERE id = ?').run(contact.id)
  expect(db.prepare('SELECT COUNT(*) AS n FROM contact_events').get()).toEqual({ n: 0 })
})

test('logContactEvent moves the status and keeps every change as an event with from and to', () => {
  const contact = person()
  expect(logContactEvent(db, contact.id, { kind: 'drafted', body: 'Hi Alex' }).contact.status).toBe('drafted')
  expect(logContactEvent(db, contact.id, { kind: 'sent', body: 'Hi Alex' }).contact.status).toBe('requested')
  expect(logContactEvent(db, contact.id, { kind: 'connected' }).contact.status).toBe('connected')
  const reply = logContactEvent(db, contact.id, { kind: 'reply', body: 'Happy to chat' })
  expect(reply.contact.status).toBe('replied')
  expect(reply.event).toMatchObject({ kind: 'reply', from_status: 'connected', to_status: 'replied', body: 'Happy to chat', channel: 'linkedin' })
  const note = logContactEvent(db, contact.id, { kind: 'note', body: 'Prefers mornings' })
  expect(note.contact.status).toBe('replied')
  expect(note.event).toMatchObject({ from_status: null, to_status: null })
  const timeline = getContact(db, contact.id)!.events.map((event) => [event.kind, event.from_status, event.to_status])
  expect(timeline).toEqual([
    ['found', null, 'found'], ['drafted', 'found', 'drafted'], ['sent', 'drafted', 'requested'],
    ['connected', 'requested', 'connected'], ['reply', 'connected', 'replied'], ['note', null, null],
  ])
})

test('drafted moves only from found, and a reply never undoes referred, meeting or declined', () => {
  const contact = person()
  logContactEvent(db, contact.id, { kind: 'sent' })
  expect(logContactEvent(db, contact.id, { kind: 'drafted' }).contact.status).toBe('requested')
  for (const status of ['referred', 'meeting', 'declined'] as const) {
    setContactStatus(db, contact.id, status)
    const { contact: after, event } = logContactEvent(db, contact.id, { kind: 'reply', body: 'Thanks' })
    expect(after.status).toBe(status)
    expect(event.to_status).toBeNull()
  }
  setContactStatus(db, contact.id, 'no_reply')
  expect(logContactEvent(db, contact.id, { kind: 'reply' }).contact.status).toBe('replied')
})

test('setContactStatus sets any status and records from and to', () => {
  const contact = person()
  const { contact: after, event } = setContactStatus(db, contact.id, 'meeting', 'Coffee on Friday')
  expect(after.status).toBe('meeting')
  expect(event).toMatchObject({ kind: 'status_change', from_status: 'found', to_status: 'meeting', body: 'Coffee on Friday' })
  expect(setContactStatus(db, contact.id, 'found').event).toMatchObject({ from_status: 'meeting', to_status: 'found' })
  expect(() => setContactStatus(db, contact.id, 'ghosted' as never)).toThrow('status must be one of')
  expect(() => setContactStatus(db, 9999, 'found')).toThrow('contact 9999 not found')
})

test('logContactEvent refuses unknown kinds, channels and dates', () => {
  const contact = person()
  expect(() => logContactEvent(db, contact.id, { kind: 'status_change' as never })).toThrow('kind must be one of')
  expect(() => logContactEvent(db, contact.id, { kind: 'found' as never })).toThrow('kind must be one of')
  expect(() => logContactEvent(db, contact.id, { kind: 'note', channel: 'fax' as never })).toThrow('channel must be one of')
  expect(() => logContactEvent(db, contact.id, { kind: 'note', occurredAt: 'yesterday' })).toThrow('occurred_at')
  expect(() => logContactEvent(db, 9999, { kind: 'note' })).toThrow('contact 9999 not found')
})

test('a sent event past the daily cap on the same local day is refused', () => {
  const contacts = [person(), person(), person()]
  const noon = localNoon()
  logContactEvent(db, contacts[0]!.id, { kind: 'sent', occurredAt: noon.toISOString(), dailySendCap: 2 })
  logContactEvent(db, contacts[1]!.id, { kind: 'sent', occurredAt: noon.toISOString(), dailySendCap: 2 })
  expect(sentToday(db, noon)).toBe(2)
  expect(() => logContactEvent(db, contacts[2]!.id, { kind: 'sent', occurredAt: noon.toISOString(), dailySendCap: 2 }))
    .toThrow('daily send cap reached: 2 of 2')
  expect(getContact(db, contacts[2]!.id)!.status).toBe('found')
  expect(logContactEvent(db, contacts[2]!.id, { kind: 'note', dailySendCap: 2, occurredAt: noon.toISOString() }).event.kind).toBe('note')
  const tomorrow = localNoon(1)
  expect(logContactEvent(db, contacts[2]!.id, { kind: 'sent', occurredAt: tomorrow.toISOString(), dailySendCap: 2 }).contact.status)
    .toBe('requested')
  expect(sentToday(db, tomorrow)).toBe(1)
  expect(() => logContactEvent(db, contacts[2]!.id, { kind: 'sent', dailySendCap: -1 })).toThrow('dailySendCap')
})

test('the cap counts by local calendar day, from local midnight to local midnight', () => {
  const [early, late, next] = [person(), person(), person()]
  const start = localNoon()
  start.setHours(0, 0, 0, 0)
  const end = localNoon()
  end.setHours(23, 59, 59, 0)
  const nextMidnight = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)
  logContactEvent(db, early.id, { kind: 'sent', occurredAt: start.toISOString() })
  logContactEvent(db, late.id, { kind: 'sent', occurredAt: end.toISOString() })
  logContactEvent(db, next.id, { kind: 'sent', occurredAt: nextMidnight.toISOString() })
  expect(sentToday(db, localNoon())).toBe(2)
  expect(sentToday(db, nextMidnight)).toBe(1)
})

test('noReplyDue lists requested contacts with no reply after the set days', () => {
  const now = localNoon()
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
  const stale = person()
  logContactEvent(db, stale.id, { kind: 'sent', occurredAt: daysAgo(15) })
  const fresh = person()
  logContactEvent(db, fresh.id, { kind: 'sent', occurredAt: daysAgo(3) })
  const exact = person()
  logContactEvent(db, exact.id, { kind: 'sent', occurredAt: daysAgo(14) })
  const answered = person()
  logContactEvent(db, answered.id, { kind: 'sent', occurredAt: daysAgo(20) })
  logContactEvent(db, answered.id, { kind: 'reply', occurredAt: daysAgo(18) })
  const nudged = person()
  logContactEvent(db, nudged.id, { kind: 'sent', occurredAt: daysAgo(2) })
  db.prepare(`INSERT INTO contact_events (contact_id, kind, occurred_at, created_at) VALUES (?, 'sent', ?, ?)`)
    .run(nudged.id, daysAgo(30), daysAgo(30))
  person()
  const due = noReplyDue(db, 14, now)
  expect(due.map((contact) => contact.id)).toEqual([stale.id, exact.id])
  expect(due[0]).toMatchObject({ status: 'requested', last_sent_at: daysAgo(15) })
  expect(noReplyDue(db, 1, now).map((contact) => contact.id)).toEqual([stale.id, exact.id, fresh.id, nudged.id])
  expect(() => noReplyDue(db, 0, now)).toThrow('days must be')
})

test('listContacts filters, pages and carries the latest event time', () => {
  const app = application()
  const a = person({ company: 'Acme', application_id: app.id })
  const b = person({ company: 'Globex', channel: 'email', email: 'b@example.com' })
  logContactEvent(db, b.id, { kind: 'sent', occurredAt: '2030-01-01T09:00:00.000Z' })
  const all = listContacts(db)
  expect(all.map((contact) => contact.id)).toEqual([b.id, a.id])
  expect(all[0]!.last_event_at).toBe('2030-01-01T09:00:00.000Z')
  expect(listContacts(db, { status: 'requested' }).map((c) => c.id)).toEqual([b.id])
  expect(listContacts(db, { company: 'acme' }).map((c) => c.id)).toEqual([a.id])
  expect(listContacts(db, { application_id: app.id }).map((c) => c.id)).toEqual([a.id])
  expect(listContacts(db, { channel: 'email' }).map((c) => c.id)).toEqual([b.id])
  expect(listContacts(db, { limit: 1, offset: 1 }).map((c) => c.id)).toEqual([a.id])
  expect(() => listContacts(db, { limit: 0 })).toThrow('limit must be')
  expect(() => listContacts(db, { status: 'nope' as never })).toThrow('status must be one of')
  expect(getContact(db, 9999)).toBeUndefined()
})

test('the network terms notice is unshown until marked, and marking again keeps the first time', () => {
  expect(networkNoticeShownAt(db)).toBeNull()
  const first = markNetworkNoticeShown(db)
  expect(networkNoticeShownAt(db)).toBe(first)
  expect(markNetworkNoticeShown(db)).toBe(first)
})

test('networkNoticeDue owes the first notice, and the full-auto one when full auto is on and it was never given', () => {
  expect(NETWORK_NOTICE_KINDS).toEqual(['first', 'full_auto'])
  expect(networkNoticeDue(db, false)).toBe('first')
  expect(networkNoticeDue(db, true)).toBe('full_auto')
  markNetworkNoticeShown(db, 'first')
  expect(networkNoticeDue(db, false)).toBeNull()
  expect(networkNoticeDue(db, true)).toBe('full_auto')
  expect(networkNoticeShownAt(db, 'full_auto')).toBeNull()
  const fullAuto = markNetworkNoticeShown(db, 'full_auto')
  expect(networkNoticeShownAt(db, 'full_auto')).toBe(fullAuto)
  expect(networkNoticeDue(db, true)).toBeNull()
  expect(networkNoticeDue(db, false)).toBeNull()
})

test('a second sent event for the same contact is refused, one intro per person, and changes nothing', () => {
  const contact = person()
  const noon = localNoon()
  logContactEvent(db, contact.id, { kind: 'sent', body: 'Hi Alex', occurredAt: noon.toISOString(), dailySendCap: 10 })
  for (const occurredAt of [noon.toISOString(), localNoon(1).toISOString()]) {
    expect(() => logContactEvent(db, contact.id, { kind: 'sent', body: 'Hi again', occurredAt, dailySendCap: 10 }))
      .toThrow('one intro per person')
  }
  expect(() => logContactEvent(db, contact.id, { kind: 'sent' })).toThrow(`contact ${contact.id} already has a sent message`)
  const events = getContact(db, contact.id)!.events
  expect(events.filter((event) => event.kind === 'sent')).toHaveLength(1)
  expect(getContact(db, contact.id)!.status).toBe('requested')
  expect(sentToday(db, noon)).toBe(1)
  expect(logContactEvent(db, contact.id, { kind: 'reply', body: 'Sure' }).contact.status).toBe('replied')
})

test('a store at 019 with contacts and events migrates to 020 keeping every row and id', () => {
  db.close()
  box.cleanup()
  box = sandbox()
  mkdirSync(box.home, { recursive: true })
  db = openDb(dbPath(box.home))
  migrate(db, loadMigrations().filter((m) => m.version <= 19))
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
    VALUES (1, 'manual', 'https://jobs.example.com/1', 'jobs.example.com/1', 'Engineer', 'Acme', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO applications (id, posting_id, status, created_at, updated_at) VALUES (1, 1, 'applied', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO contacts (id, name, role, company, application_id, profile_url, email, channel, status, relevance,
      created_at, updated_at)
    VALUES (7, 'Alex Example', 'recruiter', 'Acme', 1, 'https://www.linkedin.com/in/alex', 'alex@example.com', 'linkedin',
      'requested', 'Hires engineers', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO contacts (id, name, company, email, created_at, updated_at)
    VALUES (9, 'Sam Example', 'Globex', 'sam@example.com', ?, ?)`).run(now, now)
  db.prepare(`INSERT INTO contact_events (id, contact_id, kind, channel, body, to_status, occurred_at, created_at)
    VALUES (3, 7, 'sent', 'linkedin', 'Hi Alex', 'requested', ?, ?)`).run(now, now)
  const before = db.prepare('SELECT * FROM contacts ORDER BY id').all() as Record<string, unknown>[]
  const events = db.prepare('SELECT * FROM contact_events ORDER BY id').all()

  expect(migrate(db)).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34])
  expect(currentVersion(db)).toBe(34)
  expect(db.prepare('SELECT * FROM contacts ORDER BY id').all())
    .toEqual(before.map((row) => ({ ...row, degree: null, department: null, team: null })))
  expect(db.prepare('SELECT * FROM contact_events ORDER BY id').all())
    .toEqual(events.map((row) => ({ ...(row as Record<string, unknown>), source: 'agent', account: null })))
  expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(getContact(db, 7)).toMatchObject({ ties: [], warmth: 'cold', events: [{ id: 3 }] })
  expect(recordContact(db, { name: 'Sam E.', company: 'Globex', email: 'SAM@example.com' })).toMatchObject({ created: false, contact: { id: 9 } })
  expect(recordContact(db, { name: 'Pat', company: 'Acme', role: 'referrer' }).contact.role).toBe('referrer')
  db.prepare('DELETE FROM contacts WHERE id = 7').run()
  expect(db.prepare('SELECT COUNT(*) AS n FROM contact_events WHERE contact_id = 7').get()).toEqual({ n: 0 })
})

test('contacts accept the referrer role, a degree, a department and a team, and refuse a bad degree', () => {
  const contact = person({ role: 'referrer', degree: 2, department: 'Engineering', team: 'Payments Platform' })
  expect(contact).toMatchObject({ role: 'referrer', degree: 2, department: 'Engineering', team: 'Payments Platform' })
  expect(updateContact(db, contact.id, { degree: null, team: 'Billing' }))
    .toMatchObject({ degree: null, team: 'Billing', department: 'Engineering' })
  expect(() => person({ degree: 4 })).toThrow('degree must be one of 1, 2, 3')
  const now = new Date().toISOString()
  expect(() => db.prepare(`INSERT INTO contacts (name, company, degree, created_at, updated_at)
    VALUES ('A', 'Acme', 0, ?, ?)`).run(now, now)).toThrow()
})

test('a tie with empty evidence, an unknown kind or listed twice is refused', () => {
  expect(TIE_KINDS).toEqual(['known', 'mutual', 'alumni_school', 'alumni_employer', 'recent_post'])
  expect(() => person({ ties: [{ kind: 'mutual', evidence: '  ' }] })).toThrow('a tie needs its evidence')
  expect(() => person({ ties: [{ kind: 'cousin', evidence: 'Shares a surname' }] })).toThrow()
  expect(() => person({ ties: [{ kind: 'mutual', evidence: 'x', via: 'Sam' }, { kind: 'mutual', evidence: 'y', via: 'Sam' }] }))
    .toThrow('ties lists mutual via Sam twice')
  expect(() => person({ ties: [{ kind: 'known', evidence: 'x'.repeat(501) }] })).toThrow()
  expect(listContacts(db)).toEqual([])
  const contact = person()
  const now = new Date().toISOString()
  expect(() => db.prepare(`INSERT INTO contact_ties (contact_id, kind, evidence, created_at) VALUES (?, 'known', ' ', ?)`)
    .run(contact.id, now)).toThrow()
  expect(() => db.prepare(`INSERT INTO contact_ties (contact_id, kind, evidence, created_at) VALUES (?, 'friend', 'x', ?)`)
    .run(contact.id, now)).toThrow()
})

test('recordContact stores ties, updateContact replaces them, and reads carry ties and warmth', () => {
  const cold = person()
  expect(cold).toMatchObject({ ties: [], warmth: 'cold' })
  const contact = person({
    ties: [
      { kind: 'recent_post', evidence: 'Posted about hiring for payments last week' },
      { kind: 'alumni_school', evidence: 'Example University, 2015', via: 'Example University' },
    ],
  })
  expect(contact.warmth).toBe('alumni')
  expect(contact.ties.map((tie) => [tie.kind, tie.via])).toEqual([['recent_post', null], ['alumni_school', 'Example University']])
  expect(getContact(db, contact.id)).toMatchObject({ warmth: 'alumni', ties: [{ kind: 'recent_post' }, { kind: 'alumni_school' }] })

  expect(updateContact(db, contact.id, { title: 'Engineer' }).ties).toHaveLength(2)
  const replaced = updateContact(db, contact.id, {
    ties: [{ kind: 'mutual', evidence: '3 mutual connections including Sam', via: 'Sam Example' }],
  })
  expect(replaced).toMatchObject({ warmth: 'mutual', ties: [{ kind: 'mutual', via: 'Sam Example' }] })
  expect(listContacts(db).find((row) => row.id === contact.id)).toMatchObject({ warmth: 'mutual', ties: [{ kind: 'mutual' }] })
  expect(listContacts(db).find((row) => row.id === cold.id)).toMatchObject({ warmth: 'cold', ties: [] })
  expect(updateContact(db, contact.id, { ties: [] })).toMatchObject({ warmth: 'cold', ties: [] })
  expect(() => updateContact(db, contact.id, { ties: [{ kind: 'known', evidence: '' }] })).toThrow('a tie needs its evidence')
})

test('listContacts order warmth ranks known, mutual, alumni, recent_post, cold, then by role decision power', () => {
  expect(WARMTH_ORDER).toEqual(['known', 'mutual', 'alumni', 'recent_post', 'cold'])
  const tie = (kind: string) => [{ kind, evidence: `The page shows ${kind}` }]
  const coldManager = person({ role: 'hiring_manager' })
  const postEmployee = person({ role: 'employee', ties: tie('recent_post') })
  const alumniEmployer = person({ role: 'other', ties: tie('alumni_employer') })
  const alumniSchool = person({ role: 'founder', ties: tie('alumni_school') })
  const mutualRecruiter = person({ role: 'recruiter', ties: [...tie('mutual'), ...tie('recent_post')] })
  const mutualManager = person({ role: 'hiring_manager', ties: tie('mutual') })
  const mutualReferrer = person({ role: 'referrer', ties: tie('mutual') })
  const known = person({ role: 'other', ties: tie('known') })
  expect(listContacts(db, { order: 'warmth' }).map((row) => row.id)).toEqual([
    known.id, mutualManager.id, mutualRecruiter.id, mutualReferrer.id, alumniSchool.id, alumniEmployer.id,
    postEmployee.id, coldManager.id,
  ])
  expect(listContacts(db, { order: 'warmth' }).map((row) => row.warmth))
    .toEqual(['known', 'mutual', 'mutual', 'mutual', 'alumni', 'alumni', 'recent_post', 'cold'])
  expect(listContacts(db, { order: 'warmth', limit: 2, offset: 1 }).map((row) => row.id)).toEqual([mutualManager.id, mutualRecruiter.id])
  expect(() => listContacts(db, { order: 'oldest' as never })).toThrow('order must be one of recent, warmth')
})

test('within one warmth and role, order warmth puts the most recent activity first', () => {
  const tie = [{ kind: 'mutual' as const, evidence: '1 mutual connection' }]
  const older = person({ ties: tie })
  const newer = person({ ties: tie })
  expect(listContacts(db, { order: 'warmth' }).map((row) => row.id)).toEqual([newer.id, older.id])
  logContactEvent(db, older.id, { kind: 'note', occurredAt: '2030-01-01T09:00:00.000Z' })
  expect(listContacts(db, { order: 'warmth' }).map((row) => row.id)).toEqual([older.id, newer.id])
})

test('deleting a contact deletes its ties', () => {
  const contact = person({ ties: [{ kind: 'known', evidence: '1st-degree connection' }] })
  db.prepare('DELETE FROM contacts WHERE id = ?').run(contact.id)
  expect(db.prepare('SELECT COUNT(*) AS n FROM contact_ties').get()).toEqual({ n: 0 })
})

test('a store at 020 migrates to 021 with every existing contact event reading source agent', () => {
  db.close()
  box.cleanup()
  box = sandbox()
  mkdirSync(box.home, { recursive: true })
  db = openDb(dbPath(box.home))
  migrate(db, loadMigrations().filter((m) => m.version <= 20))
  const now = '2026-01-02T03:04:05.000Z'
  db.prepare(`INSERT INTO contacts (id, name, company, created_at, updated_at) VALUES (7, 'Alex Example', 'Acme', ?, ?)`)
    .run(now, now)
  db.prepare(`INSERT INTO contact_events (id, contact_id, kind, to_status, occurred_at, created_at)
    VALUES (3, 7, 'found', 'found', ?, ?), (4, 7, 'sent', 'requested', ?, ?)`).run(now, now, now, now)
  const before = db.prepare('SELECT * FROM contact_events ORDER BY id').all() as Record<string, unknown>[]

  expect(migrate(db)).toEqual([21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34])
  expect(db.prepare('SELECT * FROM contact_events ORDER BY id').all())
    .toEqual(before.map((row) => ({ ...row, source: 'agent', account: null })))
  expect(getContact(db, 7)!.events.map((event) => event.source)).toEqual(['agent', 'agent'])
})

test('contact events store agent, user or dashboard and refuse any other source', () => {
  expect(CONTACT_EVENT_SOURCES).toEqual(['agent', 'dashboard', 'user'])
  const byAgent = person()
  const byUser = recordContact(db, { name: 'Sam Example', company: 'Acme', email: 'sam@example.com' }, 'user').contact
  setContactStatus(db, byUser.id, 'connected', 'met at a meetup', 'user')
  setContactStatus(db, byAgent.id, 'declined', null, 'dashboard')
  logContactEvent(db, byAgent.id, { kind: 'note', body: 'moved by the user', source: 'dashboard' })
  expect(getContact(db, byAgent.id)!.events.map((event) => [event.kind, event.source]))
    .toEqual([['found', 'agent'], ['status_change', 'dashboard'], ['note', 'dashboard']])
  expect(getContact(db, byUser.id)!.events.map((event) => [event.kind, event.source]))
    .toEqual([['found', 'user'], ['status_change', 'user']])
  for (const source of ['sync', 'robot']) {
    expect(() => logContactEvent(db, byAgent.id, { kind: 'note', source: source as never })).toThrow('source must be one of')
    expect(() => setContactStatus(db, byAgent.id, 'found', null, source as never)).toThrow('source must be one of')
    expect(() => recordContact(db, { name: 'Pat', company: 'Acme' }, source as never)).toThrow('source must be one of')
  }
  const now = new Date().toISOString()
  expect(() => db.prepare(`INSERT INTO contact_events (contact_id, kind, source, occurred_at, created_at)
    VALUES (?, 'note', 'robot', ?, ?)`).run(byAgent.id, now, now)).toThrow()
})

test('with the daily cap reached by agent sends, a user or dashboard sent is still logged and never counts', () => {
  const [first, second, mine, theirs, next] = [person(), person(), person(), person(), person()]
  const at = localNoon().toISOString()
  logContactEvent(db, first.id, { kind: 'sent', occurredAt: at, dailySendCap: 2 })
  logContactEvent(db, second.id, { kind: 'sent', occurredAt: at, dailySendCap: 2 })
  expect(logContactEvent(db, mine.id, { kind: 'sent', occurredAt: at, dailySendCap: 2, source: 'user' }))
    .toMatchObject({ contact: { status: 'requested' }, event: { kind: 'sent', source: 'user' } })
  expect(logContactEvent(db, theirs.id, { kind: 'sent', occurredAt: at, dailySendCap: 0, source: 'dashboard' }).event.source)
    .toBe('dashboard')
  expect(sentToday(db, localNoon())).toBe(2)
  expect(() => logContactEvent(db, next.id, { kind: 'sent', occurredAt: at, dailySendCap: 2 })).toThrow('daily send cap reached: 2 of 2')
  expect(logContactEvent(db, next.id, { kind: 'sent', occurredAt: at, dailySendCap: 3 }).event.source).toBe('agent')
})

test('an agent sent is refused after any earlier sent; a user or dashboard sent never is', () => {
  const userFirst = person()
  logContactEvent(db, userFirst.id, { kind: 'sent', body: 'Hi from me', source: 'user' })
  expect(() => logContactEvent(db, userFirst.id, { kind: 'sent', body: 'Hi', dailySendCap: 10 })).toThrow('one intro per person')

  const agentFirst = person()
  logContactEvent(db, agentFirst.id, { kind: 'sent', body: 'Hi', dailySendCap: 10 })
  expect(logContactEvent(db, agentFirst.id, { kind: 'sent', body: 'Following up', source: 'user', dailySendCap: 0 }).event.source)
    .toBe('user')
  expect(logContactEvent(db, agentFirst.id, { kind: 'sent', body: 'Again', source: 'dashboard' }).event.source).toBe('dashboard')
  expect(getContact(db, agentFirst.id)!.events.filter((event) => event.kind === 'sent').map((event) => event.source))
    .toEqual(['agent', 'user', 'dashboard'])
})

test('noReplyDue counts from the latest sent of any source', () => {
  const now = localNoon()
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
  const contact = person()
  logContactEvent(db, contact.id, { kind: 'sent', occurredAt: daysAgo(20) })
  logContactEvent(db, contact.id, { kind: 'sent', occurredAt: daysAgo(2), source: 'user' })
  expect(noReplyDue(db, 14, now)).toEqual([])
  expect(noReplyDue(db, 1, now)).toMatchObject([{ id: contact.id, last_sent_at: daysAgo(2) }])
})
