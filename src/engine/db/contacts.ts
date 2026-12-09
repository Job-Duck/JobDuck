import { z } from 'zod'
import { MS_PER_DAY } from '../common/time'
import { formatIssues, getApplication } from './applications'
import { type Db, nowIso, one, transaction } from './client'
import { checkEventDate } from './dates'

export const CONTACT_STATUSES = [
  'found', 'drafted', 'requested', 'connected', 'replied', 'referred', 'meeting', 'no_reply', 'declined',
] as const
export const CONTACT_ROLES = ['recruiter', 'hiring_manager', 'founder', 'employee', 'other'] as const
export const CONTACT_CHANNELS = ['linkedin', 'x', 'email'] as const
export const CONTACT_EVENT_KINDS = ['found', 'drafted', 'sent', 'connected', 'reply', 'status_change', 'note'] as const

export type ContactStatus = (typeof CONTACT_STATUSES)[number]
export type ContactRole = (typeof CONTACT_ROLES)[number]
export type ContactChannel = (typeof CONTACT_CHANNELS)[number]
export type ContactEventKind = (typeof CONTACT_EVENT_KINDS)[number]
export type LoggableEventKind = Exclude<ContactEventKind, 'found' | 'status_change'>

export const LOGGABLE_EVENT_KINDS = ['drafted', 'sent', 'connected', 'reply', 'note'] as const satisfies readonly LoggableEventKind[]

export const DEFAULT_CONTACT_LIST_LIMIT = 50
export const MAX_CONTACT_LIST_LIMIT = 500

const MAX_NAME = 200
const MAX_TITLE = 200
const MAX_COMPANY = 200
const MAX_URL = 500
const MAX_EMAIL = 320
const MAX_RELEVANCE = 500
const MAX_BODY = 20_000

export interface Contact {
  id: number
  name: string
  role: ContactRole
  title: string | null
  company: string
  application_id: number | null
  profile_url: string | null
  email: string | null
  channel: ContactChannel | null
  status: ContactStatus
  relevance: string | null
  created_at: string
  updated_at: string
}

export interface ContactEvent {
  id: number
  contact_id: number
  kind: ContactEventKind
  channel: ContactChannel | null
  body: string | null
  from_status: ContactStatus | null
  to_status: ContactStatus | null
  occurred_at: string
  created_at: string
}

export interface ContactListItem extends Contact {
  last_event_at: string | null
}

export interface NoReplyContact extends Contact {
  last_sent_at: string
}

export interface ContactWithEvents extends Contact {
  events: ContactEvent[]
}

const optionalText = (max: number) => z.string().trim().max(max).nullish()
  .transform((value) => (value ? value : null))

const ContactFieldsSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(MAX_NAME),
  role: z.enum(CONTACT_ROLES).default('other'),
  title: optionalText(MAX_TITLE),
  company: z.string().trim().min(1, 'company is required').max(MAX_COMPANY),
  application_id: z.number().int().positive().nullish().transform((value) => value ?? null),
  profile_url: optionalText(MAX_URL),
  email: optionalText(MAX_EMAIL).refine((value) => value === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
    'email is invalid'),
  channel: z.enum(CONTACT_CHANNELS).nullish().transform((value) => value ?? null),
  relevance: optionalText(MAX_RELEVANCE),
}).strict()

const ContactUpdateSchema = ContactFieldsSchema.partial().strict()

export type ContactInput = z.input<typeof ContactFieldsSchema>
export type ContactUpdate = z.input<typeof ContactUpdateSchema>

export interface ContactEventInput {
  kind: LoggableEventKind
  channel?: ContactChannel | null
  body?: string | null
  occurredAt?: string
  dailySendCap?: number
}

export interface RecordContactResult {
  contact: Contact
  created: boolean
}

export interface ContactChange {
  contact: Contact
  event: ContactEvent
}

export interface ListContactsFilter {
  status?: ContactStatus
  role?: ContactRole
  company?: string
  application_id?: number
  channel?: ContactChannel
  limit?: number
  offset?: number
}

const EDITABLE_FIELDS = [
  'name', 'role', 'title', 'company', 'application_id', 'profile_url', 'email', 'channel', 'relevance',
] as const satisfies readonly (keyof Contact)[]

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new Error(formatIssues(parsed.error))
  return parsed.data
}

function oneOf<T extends string>(values: readonly T[], value: unknown, field: string): T {
  if (!(values as readonly unknown[]).includes(value)) throw new Error(`${field} must be one of ${values.join(', ')}`)
  return value as T
}

const toInstant = (value: string, field: string) => new Date(checkEventDate(value, field)).toISOString()

function requireApplication(db: Db, applicationId: number | null | undefined): void {
  if (applicationId === null || applicationId === undefined) return
  if (!getApplication(db, applicationId)) throw new Error(`application ${applicationId} not found`)
}

function findDuplicate(db: Db, profileUrl: string | null, email: string | null, exceptId = 0): Contact | undefined {
  if (profileUrl === null && email === null) return undefined
  return one<Contact>(db.prepare(`SELECT * FROM contacts
      WHERE id <> ? AND ((? IS NOT NULL AND profile_url = ?) OR (? IS NOT NULL AND lower(email) = lower(?)))
      ORDER BY id LIMIT 1`), exceptId, profileUrl, profileUrl, email, email)
}

function requireContact(db: Db, id: number): Contact {
  const contact = one<Contact>(db.prepare('SELECT * FROM contacts WHERE id = ?'), id)
  if (!contact) throw new Error(`contact ${id} not found`)
  return contact
}

interface EventRow {
  kind: ContactEventKind
  channel?: ContactChannel | null
  body?: string | null
  from?: ContactStatus | null
  to?: ContactStatus | null
  occurredAt: string
}

function insertEvent(db: Db, contactId: number, row: EventRow, now: string): ContactEvent {
  const event = one<ContactEvent>(db.prepare(`INSERT INTO contact_events
      (contact_id, kind, channel, body, from_status, to_status, occurred_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`),
    contactId, row.kind, row.channel ?? null, row.body ?? null, row.from ?? null, row.to ?? null, row.occurredAt, now)
  if (!event) throw new Error('contact event insert returned no row')
  return event
}

function moveStatus(db: Db, contact: Contact, to: ContactStatus, now: string): Contact {
  const row = one<Contact>(db.prepare('UPDATE contacts SET status = ?, updated_at = ? WHERE id = ? RETURNING *'),
    to, now, contact.id)
  if (!row) throw new Error(`contact ${contact.id} not found`)
  return row
}

export function recordContact(db: Db, input: ContactInput): RecordContactResult {
  const fields = parse(ContactFieldsSchema, input)
  return transaction(db, () => {
    const existing = findDuplicate(db, fields.profile_url, fields.email)
    if (existing) return { contact: existing, created: false }
    requireApplication(db, fields.application_id)
    const now = nowIso()
    const contact = one<Contact>(db.prepare(`INSERT INTO contacts
        (name, role, title, company, application_id, profile_url, email, channel, status, relevance, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'found', ?, ?, ?) RETURNING *`),
      fields.name, fields.role, fields.title, fields.company, fields.application_id, fields.profile_url, fields.email,
      fields.channel, fields.relevance, now, now)
    if (!contact) throw new Error('recordContact returned no contact')
    insertEvent(db, contact.id, { kind: 'found', channel: contact.channel, body: contact.relevance, to: 'found', occurredAt: now }, now)
    return { contact, created: true }
  })
}

export function updateContact(db: Db, id: number, fields: ContactUpdate): Contact {
  const valid = parse(ContactUpdateSchema, fields)
  const keys = EDITABLE_FIELDS.filter((key) => key in fields && valid[key] !== undefined)
  return transaction(db, () => {
    const contact = requireContact(db, id)
    if (keys.length === 0) return contact
    if (keys.includes('application_id')) requireApplication(db, valid.application_id)
    const profileUrl = keys.includes('profile_url') ? valid.profile_url ?? null : contact.profile_url
    const email = keys.includes('email') ? valid.email ?? null : contact.email
    const duplicate = findDuplicate(db, profileUrl, email, id)
    if (duplicate) throw new Error(`contact ${duplicate.id} already has that profile_url or email`)
    const assignments = keys.map((key) => `${key} = ?`).join(', ')
    const row = one<Contact>(db.prepare(`UPDATE contacts SET ${assignments}, updated_at = ? WHERE id = ? RETURNING *`),
      ...keys.map((key) => valid[key] ?? null), nowIso(), id)
    if (!row) throw new Error(`contact ${id} not found`)
    return row
  })
}

export function setContactStatus(db: Db, id: number, status: ContactStatus, note?: string | null): ContactChange {
  const to = oneOf(CONTACT_STATUSES, status, 'status')
  return transaction(db, () => {
    const contact = requireContact(db, id)
    const now = nowIso()
    const event = insertEvent(db, id, { kind: 'status_change', body: note?.trim() || null, from: contact.status, to, occurredAt: now }, now)
    return { contact: moveStatus(db, contact, to, now), event }
  })
}

const STATUS_FROM_EVENT: Partial<Record<LoggableEventKind, { to: ContactStatus; from: readonly ContactStatus[] }>> = {
  drafted: { to: 'drafted', from: ['found'] },
  sent: { to: 'requested', from: ['found', 'drafted'] },
  connected: { to: 'connected', from: ['found', 'drafted', 'requested', 'no_reply'] },
  reply: { to: 'replied', from: ['found', 'drafted', 'requested', 'connected', 'no_reply'] },
}

function localDayBounds(at: Date): { start: string; end: string } {
  const start = new Date(at.getFullYear(), at.getMonth(), at.getDate())
  const end = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1)
  return { start: start.toISOString(), end: end.toISOString() }
}

function sentOnLocalDay(db: Db, at: Date): number {
  const { start, end } = localDayBounds(at)
  return one<{ n: number }>(db.prepare(`SELECT COUNT(*) AS n FROM contact_events
      WHERE kind = 'sent' AND occurred_at >= ? AND occurred_at < ?`), start, end)?.n ?? 0
}

export function sentToday(db: Db, now: Date = new Date()): number {
  return sentOnLocalDay(db, now)
}

function checkDailyCap(cap: number): number {
  if (!Number.isInteger(cap) || cap < 0) throw new Error('dailySendCap must be a whole number of 0 or more')
  return cap
}

export function logContactEvent(db: Db, id: number, input: ContactEventInput): ContactChange {
  const kind = oneOf(LOGGABLE_EVENT_KINDS, input.kind, 'kind')
  const channel = input.channel == null ? null : oneOf(CONTACT_CHANNELS, input.channel, 'channel')
  const body = input.body == null ? null : input.body.trim().slice(0, MAX_BODY) || null
  const occurredAt = input.occurredAt === undefined ? nowIso() : toInstant(input.occurredAt, 'occurred_at')
  const cap = input.dailySendCap === undefined ? undefined : checkDailyCap(input.dailySendCap)
  return transaction(db, () => {
    const contact = requireContact(db, id)
    if (kind === 'sent' && cap !== undefined) {
      const sent = sentOnLocalDay(db, new Date(occurredAt))
      if (sent >= cap) {
        throw new Error(`daily send cap reached: ${sent} of ${cap} messages already sent on that day; send the rest tomorrow`)
      }
    }
    const move = STATUS_FROM_EVENT[kind]
    const to = move && move.from.includes(contact.status) ? move.to : undefined
    const now = nowIso()
    const event = insertEvent(db, id, {
      kind, channel: channel ?? (kind === 'note' ? null : contact.channel), body,
      from: to === undefined ? null : contact.status, to: to ?? null, occurredAt,
    }, now)
    const updated = to === undefined
      ? one<Contact>(db.prepare('UPDATE contacts SET updated_at = ? WHERE id = ? RETURNING *'), now, id)!
      : moveStatus(db, contact, to, now)
    return { contact: updated, event }
  })
}

const LAST_EVENT_AT = '(SELECT MAX(e.occurred_at) FROM contact_events e WHERE e.contact_id = c.id)'

export function listContacts(db: Db, filter: ListContactsFilter = {}): ContactListItem[] {
  const where: string[] = []
  const params: unknown[] = []
  if (filter.status !== undefined) {
    where.push('c.status = ?')
    params.push(oneOf(CONTACT_STATUSES, filter.status, 'status'))
  }
  if (filter.role !== undefined) {
    where.push('c.role = ?')
    params.push(oneOf(CONTACT_ROLES, filter.role, 'role'))
  }
  if (filter.channel !== undefined) {
    where.push('c.channel = ?')
    params.push(oneOf(CONTACT_CHANNELS, filter.channel, 'channel'))
  }
  if (filter.company !== undefined) {
    where.push('lower(c.company) = lower(?)')
    params.push(filter.company.trim())
  }
  if (filter.application_id !== undefined) {
    where.push('c.application_id = ?')
    params.push(filter.application_id)
  }
  const limit = filter.limit ?? DEFAULT_CONTACT_LIST_LIMIT
  const offset = filter.offset ?? 0
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_CONTACT_LIST_LIMIT) {
    throw new Error(`limit must be a whole number from 1 to ${MAX_CONTACT_LIST_LIMIT}`)
  }
  if (!Number.isInteger(offset) || offset < 0) throw new Error('offset must be a whole number of 0 or more')
  return db.prepare(`SELECT c.*, ${LAST_EVENT_AT} AS last_event_at FROM contacts c
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY COALESCE(last_event_at, c.created_at) DESC, c.id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as ContactListItem[]
}

export function getContact(db: Db, id: number): ContactWithEvents | undefined {
  const contact = one<Contact>(db.prepare('SELECT * FROM contacts WHERE id = ?'), id)
  if (!contact) return undefined
  const events = db.prepare('SELECT * FROM contact_events WHERE contact_id = ? ORDER BY occurred_at, id')
    .all(id) as ContactEvent[]
  return { ...contact, events }
}

export function contactsForApplication(db: Db, applicationId: number): Contact[] {
  return db.prepare('SELECT * FROM contacts WHERE application_id = ? ORDER BY created_at, id').all(applicationId) as Contact[]
}

export function noReplyDue(db: Db, days: number, now: Date = new Date()): NoReplyContact[] {
  if (!Number.isInteger(days) || days < 1) throw new Error('days must be a whole number of 1 or more')
  const cutoff = new Date(now.getTime() - days * MS_PER_DAY).toISOString()
  return db.prepare(`SELECT c.*, s.last_sent AS last_sent_at FROM contacts c
      JOIN (SELECT contact_id, MAX(occurred_at) AS last_sent FROM contact_events WHERE kind = 'sent' GROUP BY contact_id) s
        ON s.contact_id = c.id
      WHERE c.status = 'requested' AND s.last_sent <= ?
        AND NOT EXISTS (SELECT 1 FROM contact_events r
          WHERE r.contact_id = c.id AND r.kind = 'reply' AND r.occurred_at >= s.last_sent)
      ORDER BY s.last_sent, c.id`).all(cutoff) as NoReplyContact[]
}

export const NETWORK_NOTICE_KEY = 'network_terms_notice_shown_at'

export function networkNoticeShownAt(db: Db): string | null {
  return one<{ value: string }>(db.prepare('SELECT value FROM settings WHERE key = ?'), NETWORK_NOTICE_KEY)?.value ?? null
}

export function markNetworkNoticeShown(db: Db): string {
  const now = nowIso()
  db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING')
    .run(NETWORK_NOTICE_KEY, now, now)
  return networkNoticeShownAt(db) ?? now
}
