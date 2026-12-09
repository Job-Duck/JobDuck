import { afterEach, beforeEach, expect, test } from 'bun:test'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import type { Db } from '../src/engine/db/client'
import { createApplication } from '../src/engine/db/applications'
import { upsertPosting } from '../src/engine/db/postings'
import {
  CONTACT_CHANNELS, CONTACT_EVENT_KINDS, CONTACT_ROLES, CONTACT_STATUSES, contactsForApplication, getContact,
  listContacts, logContactEvent, markNetworkNoticeShown, networkNoticeShownAt, noReplyDue, recordContact, sentToday, setContactStatus, updateContact,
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
  expect(CONTACT_ROLES).toEqual(['recruiter', 'hiring_manager', 'founder', 'employee', 'other'])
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
  logContactEvent(db, nudged.id, { kind: 'sent', occurredAt: daysAgo(30) })
  logContactEvent(db, nudged.id, { kind: 'sent', occurredAt: daysAgo(2) })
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
