import { z } from 'zod'
import { MS_PER_DAY } from '../common/time'
import { EVENT_SOURCES, type EventSource, getApplication } from './applications'
import { formatIssues } from '../common/zod'
import { type Db, nowIso, one, transaction } from './client'
import { checkEventDate } from './dates'

export const CONTACT_STATUSES = [
  'found', 'drafted', 'requested', 'connected', 'replied', 'referred', 'meeting', 'no_reply', 'declined',
] as const
export const CONTACT_ROLES = ['recruiter', 'hiring_manager', 'founder', 'employee', 'referrer', 'other'] as const
export const ROLE_DECISION_POWER = [
  'hiring_manager', 'founder', 'recruiter', 'referrer', 'employee', 'other',
] as const satisfies readonly (typeof CONTACT_ROLES)[number][]
export const MAX_CONTACT_DEGREE = 3
export const CONTACT_DEGREES = [1, 2, MAX_CONTACT_DEGREE] as const
export const TIE_KINDS = ['known', 'mutual', 'alumni_school', 'alumni_employer', 'recent_post'] as const
export const WARMTH_ORDER = ['known', 'mutual', 'alumni', 'recent_post', 'cold'] as const
export const CONTACT_ORDERS = ['recent', 'warmth'] as const
export const CONTACT_CHANNELS = ['linkedin', 'x', 'email'] as const
export const CONTACT_EVENT_KINDS = ['found', 'drafted', 'sent', 'connected', 'reply', 'status_change', 'note'] as const

export type ContactStatus = (typeof CONTACT_STATUSES)[number]
export type ContactRole = (typeof CONTACT_ROLES)[number]
export type ContactChannel = (typeof CONTACT_CHANNELS)[number]
export type ContactEventKind = (typeof CONTACT_EVENT_KINDS)[number]
/** Who made a contact event, as on application events: agent (the default), user (something the user did and reported) or dashboard. */
export type ContactEventSource = Exclude<EventSource, 'sync'>
export const CONTACT_EVENT_SOURCES = EVENT_SOURCES.filter((source): source is ContactEventSource => source !== 'sync')
export type TieKind = (typeof TIE_KINDS)[number]
export type Warmth = (typeof WARMTH_ORDER)[number]
export type ContactOrder = (typeof CONTACT_ORDERS)[number]
export type ContactDegree = (typeof CONTACT_DEGREES)[number]

const TIE_WARMTH: Record<TieKind, Warmth> = {
  known: 'known', mutual: 'mutual', alumni_school: 'alumni', alumni_employer: 'alumni', recent_post: 'recent_post',
}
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
const MAX_TEAM = 200
export const MAX_TIE_EVIDENCE = 500
export const MAX_TIE_VIA = 200
export const MAX_TIES = 20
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
  degree: ContactDegree | null
  department: string | null
  team: string | null
  created_at: string
  updated_at: string
}

export interface ContactTie {
  id: number
  contact_id: number
  kind: TieKind
  evidence: string
  via: string | null
  created_at: string
}

export interface ContactWithTies extends Contact {
  ties: ContactTie[]
  warmth: Warmth
}

export interface ContactEvent {
  id: number
  contact_id: number
  kind: ContactEventKind
  channel: ContactChannel | null
  body: string | null
  from_status: ContactStatus | null
  to_status: ContactStatus | null
  source: ContactEventSource
  /** The normalized account an agent send ran from, or the one the user named for their own send. */
  account: string | null
  occurred_at: string
  created_at: string
}

export interface ContactListItem extends ContactWithTies {
  last_event_at: string | null
}

export interface NoReplyContact extends Contact {
  last_sent_at: string
}

export interface ContactWithEvents extends ContactWithTies {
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
  degree: z.number().int().refine((value) => (CONTACT_DEGREES as readonly number[]).includes(value),
    `degree must be one of ${CONTACT_DEGREES.join(', ')}`)
    .nullish().transform((value) => (value ?? null) as ContactDegree | null),
  department: optionalText(MAX_TEAM),
  team: optionalText(MAX_TEAM),
  ties: z.array(z.object({
    kind: z.enum(TIE_KINDS),
    evidence: z.string().trim().min(1, 'a tie needs its evidence from the page').max(MAX_TIE_EVIDENCE),
    via: optionalText(MAX_TIE_VIA),
  }).strict()).max(MAX_TIES).optional().superRefine((ties, ctx) => {
    const seen = new Set<string>()
    for (const tie of ties ?? []) {
      const key = `${tie.kind}\u0000${tie.via ?? ''}`
      if (seen.has(key)) ctx.addIssue({ code: 'custom', message: `ties lists ${tie.kind}${tie.via ? ` via ${tie.via}` : ''} twice` })
      seen.add(key)
    }
  }),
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
  source?: ContactEventSource
  account?: string | null
}

export interface RecordContactResult {
  contact: ContactWithTies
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
  order?: ContactOrder
  limit?: number
  offset?: number
}

const EDITABLE_FIELDS = [
  'name', 'role', 'title', 'company', 'application_id', 'profile_url', 'email', 'channel', 'relevance',
  'degree', 'department', 'team',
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

type TieInput = NonNullable<z.output<typeof ContactFieldsSchema>['ties']>

export function warmthOf(ties: readonly Pick<ContactTie, 'kind'>[]): Warmth {
  const ranks = ties.map((tie) => WARMTH_ORDER.indexOf(TIE_WARMTH[tie.kind]))
  return WARMTH_ORDER[Math.min(WARMTH_ORDER.length - 1, ...ranks)]!
}

function tiesByContact(db: Db, ids: readonly number[]): Map<number, ContactTie[]> {
  const byContact = new Map<number, ContactTie[]>(ids.map((id) => [id, []]))
  if (ids.length === 0) return byContact
  const rows = db.prepare(`SELECT * FROM contact_ties WHERE contact_id IN (${ids.map(() => '?').join(', ')})
      ORDER BY contact_id, id`).all(...ids) as ContactTie[]
  for (const row of rows) byContact.get(row.contact_id)?.push(row)
  return byContact
}

function withTies<T extends Contact>(db: Db, contacts: T[]): (T & { ties: ContactTie[]; warmth: Warmth })[] {
  const byContact = tiesByContact(db, contacts.map((contact) => contact.id))
  return contacts.map((contact) => {
    const ties = byContact.get(contact.id) ?? []
    return { ...contact, ties, warmth: warmthOf(ties) }
  })
}

const withTiesOne = <T extends Contact>(db: Db, contact: T) => withTies(db, [contact])[0]!

function replaceTies(db: Db, contactId: number, ties: TieInput, now: string): void {
  db.prepare('DELETE FROM contact_ties WHERE contact_id = ?').run(contactId)
  const insert = db.prepare('INSERT INTO contact_ties (contact_id, kind, evidence, via, created_at) VALUES (?, ?, ?, ?, ?)')
  for (const tie of ties) insert.run(contactId, tie.kind, tie.evidence, tie.via, now)
}

interface EventRow {
  kind: ContactEventKind
  channel?: ContactChannel | null
  body?: string | null
  from?: ContactStatus | null
  to?: ContactStatus | null
  source: ContactEventSource
  account?: string | null
  occurredAt: string
}

function insertEvent(db: Db, contactId: number, row: EventRow, now: string): ContactEvent {
  const event = one<ContactEvent>(db.prepare(`INSERT INTO contact_events
      (contact_id, kind, channel, body, from_status, to_status, source, account, occurred_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`),
    contactId, row.kind, row.channel ?? null, row.body ?? null, row.from ?? null, row.to ?? null, row.source,
    row.account?.trim() || null, row.occurredAt, now)
  if (!event) throw new Error('contact event insert returned no row')
  return event
}

function moveStatus(db: Db, contact: Contact, to: ContactStatus, now: string): Contact {
  const row = one<Contact>(db.prepare('UPDATE contacts SET status = ?, updated_at = ? WHERE id = ? RETURNING *'),
    to, now, contact.id)
  if (!row) throw new Error(`contact ${contact.id} not found`)
  return row
}

export function recordContact(db: Db, input: ContactInput, source: ContactEventSource = 'agent'): RecordContactResult {
  const fields = parse(ContactFieldsSchema, input)
  const eventSource = oneOf(CONTACT_EVENT_SOURCES, source, 'source')
  return transaction(db, () => {
    const existing = findDuplicate(db, fields.profile_url, fields.email)
    if (existing) return { contact: withTiesOne(db, existing), created: false }
    requireApplication(db, fields.application_id)
    const now = nowIso()
    const contact = one<Contact>(db.prepare(`INSERT INTO contacts
        (name, role, title, company, application_id, profile_url, email, channel, status, relevance,
         degree, department, team, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'found', ?, ?, ?, ?, ?, ?) RETURNING *`),
      fields.name, fields.role, fields.title, fields.company, fields.application_id, fields.profile_url, fields.email,
      fields.channel, fields.relevance, fields.degree, fields.department, fields.team, now, now)
    if (!contact) throw new Error('recordContact returned no contact')
    insertEvent(db, contact.id, { kind: 'found', channel: contact.channel, body: contact.relevance, to: 'found', source: eventSource, occurredAt: now }, now)
    replaceTies(db, contact.id, fields.ties ?? [], now)
    return { contact: withTiesOne(db, contact), created: true }
  })
}

export function updateContact(db: Db, id: number, fields: ContactUpdate): ContactWithTies {
  const valid = parse(ContactUpdateSchema, fields)
  const keys = EDITABLE_FIELDS.filter((key) => key in fields && valid[key] !== undefined)
  return transaction(db, () => {
    const contact = requireContact(db, id)
    const now = nowIso()
    if (valid.ties !== undefined) replaceTies(db, id, valid.ties, now)
    if (keys.length === 0) {
      if (valid.ties === undefined) return withTiesOne(db, contact)
      return withTiesOne(db, one<Contact>(db.prepare('UPDATE contacts SET updated_at = ? WHERE id = ? RETURNING *'), now, id)!)
    }
    if (keys.includes('application_id')) requireApplication(db, valid.application_id)
    const profileUrl = keys.includes('profile_url') ? valid.profile_url ?? null : contact.profile_url
    const email = keys.includes('email') ? valid.email ?? null : contact.email
    const duplicate = findDuplicate(db, profileUrl, email, id)
    if (duplicate) throw new Error(`contact ${duplicate.id} already has that profile_url or email`)
    const assignments = keys.map((key) => `${key} = ?`).join(', ')
    const row = one<Contact>(db.prepare(`UPDATE contacts SET ${assignments}, updated_at = ? WHERE id = ? RETURNING *`),
      ...keys.map((key) => valid[key] ?? null), now, id)
    if (!row) throw new Error(`contact ${id} not found`)
    return withTiesOne(db, row)
  })
}

export function setContactStatus(
  db: Db, id: number, status: ContactStatus, note?: string | null, source: ContactEventSource = 'agent',
): ContactChange {
  const to = oneOf(CONTACT_STATUSES, status, 'status')
  const eventSource = oneOf(CONTACT_EVENT_SOURCES, source, 'source')
  return transaction(db, () => {
    const contact = requireContact(db, id)
    const now = nowIso()
    const event = insertEvent(db, id, { kind: 'status_change', body: note?.trim() || null, from: contact.status, to, source: eventSource, occurredAt: now }, now)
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
      WHERE kind = 'sent' AND source = 'agent' AND occurred_at >= ? AND occurred_at < ?`), start, end)?.n ?? 0
}

/** The agent's sends on the user's local day: what the daily cap counts. Messages the user sent themselves never count. */
export function sentToday(db: Db, now: Date = new Date()): number {
  return sentOnLocalDay(db, now)
}

function checkDailyCap(cap: number): number {
  if (!Number.isInteger(cap) || cap < 0) throw new Error('dailySendCap must be a whole number of 0 or more')
  return cap
}

function hasSent(db: Db, contactId: number): boolean {
  return one(db.prepare(`SELECT 1 FROM contact_events WHERE contact_id = ? AND kind = 'sent' LIMIT 1`), contactId) !== undefined
}

/**
 * Only the agent's sent is limited: it is refused once the contact has any sent (the agent's one intro, or a message
 * the user sent themselves) and once the agent's sends reach the daily cap. A user or dashboard sent is never refused.
 */
export function logContactEvent(db: Db, id: number, input: ContactEventInput): ContactChange {
  const kind = oneOf(LOGGABLE_EVENT_KINDS, input.kind, 'kind')
  const channel = input.channel == null ? null : oneOf(CONTACT_CHANNELS, input.channel, 'channel')
  const body = input.body == null ? null : input.body.trim().slice(0, MAX_BODY) || null
  const occurredAt = input.occurredAt === undefined ? nowIso() : toInstant(input.occurredAt, 'occurred_at')
  const cap = input.dailySendCap === undefined ? undefined : checkDailyCap(input.dailySendCap)
  const source = oneOf(CONTACT_EVENT_SOURCES, input.source ?? 'agent', 'source')
  const agentSend = kind === 'sent' && source === 'agent'
  return transaction(db, () => {
    const contact = requireContact(db, id)
    if (agentSend && hasSent(db, id)) {
      throw new Error(`contact ${id} already has a sent message: one intro per person, and none once the user has `
        + 'messaged them; the user carries the conversation from here')
    }
    if (agentSend && cap !== undefined) {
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
      from: to === undefined ? null : contact.status, to: to ?? null, source, account: input.account, occurredAt,
    }, now)
    const updated = to === undefined
      ? one<Contact>(db.prepare('UPDATE contacts SET updated_at = ? WHERE id = ? RETURNING *'), now, id)!
      : moveStatus(db, contact, to, now)
    return { contact: updated, event }
  })
}

const LAST_EVENT_AT = '(SELECT MAX(e.occurred_at) FROM contact_events e WHERE e.contact_id = c.id)'
const sqlRank = (column: string, ranks: [string, number][], otherwise: number) =>
  `CASE ${column} ${ranks.map(([value, rank]) => `WHEN '${value}' THEN ${rank}`).join(' ')} ELSE ${otherwise} END`
const COLD_RANK = WARMTH_ORDER.indexOf('cold')
const TIE_RANK = sqlRank('t.kind', TIE_KINDS.map((kind) => [kind, WARMTH_ORDER.indexOf(TIE_WARMTH[kind])]), COLD_RANK)
const WARMTH_RANK = `COALESCE((SELECT MIN(${TIE_RANK}) FROM contact_ties t WHERE t.contact_id = c.id), ${COLD_RANK})`
const ROLE_RANK = sqlRank('c.role', ROLE_DECISION_POWER.map((role, rank) => [role, rank]), ROLE_DECISION_POWER.length)
const RECENT_FIRST = 'COALESCE(last_event_at, c.created_at) DESC, c.id DESC'
const ORDER_BY: Record<ContactOrder, string> = {
  recent: RECENT_FIRST,
  warmth: `${WARMTH_RANK}, ${ROLE_RANK}, ${RECENT_FIRST}`,
}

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
  const order = oneOf(CONTACT_ORDERS, filter.order ?? 'recent', 'order')
  const rows = db.prepare(`SELECT c.*, ${LAST_EVENT_AT} AS last_event_at FROM contacts c
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY ${ORDER_BY[order]} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as (Contact & { last_event_at: string | null })[]
  return withTies(db, rows)
}

export function getContact(db: Db, id: number): ContactWithEvents | undefined {
  const contact = one<Contact>(db.prepare('SELECT * FROM contacts WHERE id = ?'), id)
  if (!contact) return undefined
  const events = db.prepare('SELECT * FROM contact_events WHERE contact_id = ? ORDER BY occurred_at, id')
    .all(id) as ContactEvent[]
  return { ...withTiesOne(db, contact), events }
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
export const NETWORK_FULL_AUTO_NOTICE_KEY = 'network_full_auto_notice_shown_at'

/** first: LinkedIn's User Agreement forbids automated messaging. full_auto: that, and the agent now sends without asking. */
export const NETWORK_NOTICE_KINDS = ['first', 'full_auto'] as const
export type NetworkNoticeKind = (typeof NETWORK_NOTICE_KINDS)[number]

const LINKEDIN_TERMS_NOTICE = 'LinkedIn\'s User Agreement forbids automated tools that send messages, so sending '
  + 'through Job Duck can get your LinkedIn account restricted, even one message at a time. You may send any message '
  + 'yourself instead.'

/** The exact text the agent gives the user for each notice, word for word. */
export const NETWORK_NOTICE_TEXT: Record<NetworkNoticeKind, string> = {
  first: LINKEDIN_TERMS_NOTICE,
  full_auto: `${LINKEDIN_TERMS_NOTICE} Full auto is on: Job Duck now sends each drafted intro without asking, within the `
    + 'daily cap; switch back to approving each message in Settings (jobduck dashboard --view settings).',
}

const NOTICE_KEYS: Record<NetworkNoticeKind, string> = {
  first: NETWORK_NOTICE_KEY,
  full_auto: NETWORK_FULL_AUTO_NOTICE_KEY,
}

export function networkNoticeShownAt(db: Db, kind: NetworkNoticeKind = 'first'): string | null {
  return one<{ value: string }>(db.prepare('SELECT value FROM settings WHERE key = ?'), NOTICE_KEYS[kind])?.value ?? null
}

export function markNetworkNoticeShown(db: Db, kind: NetworkNoticeKind = 'first'): string {
  const now = nowIso()
  db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING')
    .run(NOTICE_KEYS[kind], now, now)
  return networkNoticeShownAt(db, kind) ?? now
}

/** The notice still owed to the user: full_auto when full auto is on and was never announced, else first until it was given. */
export function networkNoticeDue(db: Db, fullAuto: boolean): NetworkNoticeKind | null {
  if (fullAuto && networkNoticeShownAt(db, 'full_auto') === null) return 'full_auto'
  return networkNoticeShownAt(db, 'first') === null ? 'first' : null
}
