import { z } from 'zod'
import { isPlainObject } from '../common/guards'
import { parseJsonOr } from '../common/json'
import { MS_PER_DAY, localDate } from '../common/time'
import { formatIssues } from '../common/zod'
import {
  type Application, type ApplicationEvent, type EventSource, getApplication, revertRemovedEvent, STATUS_RANK, TERMINAL_STATUSES,
} from './applications'
import { type Db, nowIso, one, transaction } from './client'
import { checkEventDate, EVENT_DATE, eventDateMessage, ISO_DATE_LENGTH } from './dates'

export const INTERVIEW_STAGES = [
  'information', 'phone_screen', 'online_assessment', 'hiring_manager', 'technical',
  'behavioral', 'system_design', 'onsite', 'take_home', 'other',
] as const
export const OFFER_STAGES = ['verbal', 'written'] as const
export const STAGE_TYPES = [...INTERVIEW_STAGES, ...OFFER_STAGES] as const
export const STAGE_OUTCOMES = ['pending', 'advanced', 'rejected', 'ghosted', 'cancelled'] as const
export const STAGE_KINDS = ['interviewing', 'offered'] as const
const CANCELLED_OUTCOME: (typeof STAGE_OUTCOMES)[number] = 'cancelled'

export type InterviewStage = (typeof INTERVIEW_STAGES)[number]
export type OfferStage = (typeof OFFER_STAGES)[number]
export type StageType = (typeof STAGE_TYPES)[number]
export type StageOutcome = (typeof STAGE_OUTCOMES)[number]
export type StageKind = (typeof STAGE_KINDS)[number]

export const MAX_CONTACTS = 20
const MAX_CONTACT_NAME = 200
const MAX_CONTACT_TITLE = 200
const MAX_EMAIL_LENGTH = 320
const MAX_PHONE_LENGTH = 50
const MAX_URL_LENGTH = 500
export const SCHEDULED_AT = EVENT_DATE
export const SCHEDULED_AT_MESSAGE = eventDateMessage('scheduled_at')

const optionalText = (max: number) => z.string().trim().max(max).nullish()
  .transform((value) => (value ? value : undefined))

export const ContactSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(MAX_CONTACT_NAME),
  title: optionalText(MAX_CONTACT_TITLE),
  email: optionalText(MAX_EMAIL_LENGTH).refine((value) => value === undefined || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
    'email is invalid'),
  phone: optionalText(MAX_PHONE_LENGTH),
  linkedin: optionalText(MAX_URL_LENGTH),
})
export const ContactsSchema = z.array(ContactSchema).max(MAX_CONTACTS, `at most ${MAX_CONTACTS} contacts`)

export type Contact = z.output<typeof ContactSchema>
export type ContactInput = z.input<typeof ContactSchema>

export interface Stage extends Omit<ApplicationEvent, 'to_status' | 'stage_type' | 'outcome'> {
  to_status: StageKind
  stage_type: StageType
  outcome: StageOutcome | null
  contacts: Contact[]
}

export interface AddStageInput {
  kind: StageKind
  stageType: StageType
  scheduledAt?: string | null
  outcome?: StageOutcome | null
  note?: string | null
  contacts?: ContactInput[]
  source?: EventSource
  appliedAt?: string
}

export interface StagePatch {
  stageType?: StageType
  scheduledAt?: string | null
  outcome?: StageOutcome | null
  note?: string | null
  contacts?: ContactInput[]
}

const isStageKind = (status: string): status is StageKind => (STAGE_KINDS as readonly string[]).includes(status)

export function stageTypesFor(kind: StageKind): readonly StageType[] {
  return kind === 'interviewing' ? INTERVIEW_STAGES : OFFER_STAGES
}

function checkStageType(kind: StageKind, stageType: string): StageType {
  const allowed = stageTypesFor(kind)
  if (!(allowed as readonly string[]).includes(stageType)) {
    throw new Error(`stage_type ${stageType} is not valid for ${kind}; use one of ${allowed.join(', ')}`)
  }
  return stageType as StageType
}

function checkOutcome(outcome: string | null): StageOutcome | null {
  if (outcome !== null && !(STAGE_OUTCOMES as readonly string[]).includes(outcome)) {
    throw new Error(`outcome ${outcome} is not valid; use one of ${STAGE_OUTCOMES.join(', ')}`)
  }
  return outcome as StageOutcome | null
}

function checkScheduledAt(value: string | null): string | null {
  return value === null ? null : checkEventDate(value, 'scheduled_at')
}

function checkContacts(contacts: ContactInput[]): Contact[] {
  const parsed = ContactsSchema.safeParse(contacts)
  if (!parsed.success) throw new Error(`contacts: ${formatIssues(parsed.error)}`)
  return parsed.data
}

function parseMetadata(metadata: string | null): Record<string, unknown> {
  const parsed = parseJsonOr(metadata, {})
  return isPlainObject(parsed) ? parsed : {}
}

export function parseContacts(metadata: string | null): Contact[] {
  const contacts = parseMetadata(metadata).contacts
  if (!Array.isArray(contacts)) return []
  return contacts.flatMap((contact) => {
    const parsed = ContactSchema.safeParse(contact)
    return parsed.success ? [parsed.data] : []
  })
}

const withContacts = (metadata: string | null, contacts: Contact[]) =>
  JSON.stringify({ ...parseMetadata(metadata), contacts })

const toStage = (event: ApplicationEvent): Stage => ({
  ...event,
  to_status: event.to_status as StageKind,
  stage_type: event.stage_type as StageType,
  outcome: event.outcome as StageOutcome | null,
  contacts: parseContacts(event.metadata),
})

function getStageEvent(db: Db, eventId: number): ApplicationEvent {
  const event = one<ApplicationEvent>(db.prepare(`SELECT e.* FROM application_events e
      JOIN applications a ON a.id = e.application_id
      WHERE e.id = ? AND a.deleted_at IS NULL`), eventId)
  if (!event) throw new Error(`event ${eventId} not found`)
  if (event.stage_type === null || event.kind !== null || !isStageKind(event.to_status)) {
    throw new Error(`event ${eventId} is not an interview or offer stage`)
  }
  return event
}

export function getStage(db: Db, eventId: number): Stage {
  return toStage(getStageEvent(db, eventId))
}

export function listStages(db: Db, applicationId: number): Stage[] {
  return (db.prepare(`SELECT * FROM application_events
      WHERE application_id = ? AND stage_type IS NOT NULL AND kind IS NULL AND to_status IN ('interviewing', 'offered')
      ORDER BY COALESCE(scheduled_at, created_at), id`)
    .all(applicationId) as ApplicationEvent[]).map(toStage)
}

const touchApplication = (db: Db, applicationId: number, now: string) =>
  db.prepare('UPDATE applications SET updated_at = ? WHERE id = ?').run(now, applicationId)

export function addStage(db: Db, applicationId: number, input: AddStageInput): { application: Application; stage: Stage } {
  if (!isStageKind(input.kind)) throw new Error(`kind must be one of ${STAGE_KINDS.join(', ')}`)
  const stageType = checkStageType(input.kind, input.stageType)
  const outcome = checkOutcome(input.outcome === undefined ? (input.kind === 'interviewing' ? 'pending' : null) : input.outcome)
  const scheduledAt = checkScheduledAt(input.scheduledAt ?? null)
  const appliedAt = input.appliedAt === undefined ? null : checkEventDate(input.appliedAt, 'applied_at')
  const contacts = input.contacts === undefined ? undefined : checkContacts(input.contacts)
  const source = input.source ?? 'agent'
  return transaction(db, () => {
    const current = getApplication(db, applicationId)
    if (!current) throw new Error(`application ${applicationId} not found`)
    const now = nowIso()
    const advance = STATUS_RANK[current.status] < STATUS_RANK[input.kind]
    const application = one<Application>(db.prepare(`UPDATE applications
        SET status = ?, pending_reason = ?, pending_blocker = ?, pending_key = ?, applied_at = COALESCE(applied_at, ?), updated_at = ?
        WHERE id = ?
        RETURNING *`),
      advance ? input.kind : current.status, advance ? null : current.pending_reason, advance ? null : current.pending_blocker,
      advance ? null : current.pending_key, appliedAt, now, applicationId)
    if (!application) throw new Error(`application ${applicationId} not found`)
    const event = one<ApplicationEvent>(db.prepare(`INSERT INTO application_events
        (application_id, from_status, to_status, note, source, metadata, stage_type, scheduled_at, outcome, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING *`),
      applicationId, current.status, input.kind, input.note ?? null, source,
      contacts === undefined ? null : JSON.stringify({ contacts }), stageType, scheduledAt, outcome, now)
    if (!event) throw new Error('addStage returned no event')
    return { application, stage: toStage(event) }
  })
}

export function updateStage(db: Db, eventId: number, patch: StagePatch): Stage {
  return transaction(db, () => {
    const event = getStageEvent(db, eventId)
    const kind = event.to_status as StageKind
    const assignments: string[] = []
    const params: unknown[] = []
    const set = (column: string, value: unknown) => {
      assignments.push(`${column} = ?`)
      params.push(value)
    }
    if (patch.stageType !== undefined) set('stage_type', checkStageType(kind, patch.stageType))
    if (patch.scheduledAt !== undefined) set('scheduled_at', checkScheduledAt(patch.scheduledAt))
    if (patch.outcome !== undefined) set('outcome', checkOutcome(patch.outcome))
    if (patch.note !== undefined) set('note', patch.note)
    if (patch.contacts !== undefined) set('metadata', withContacts(event.metadata, checkContacts(patch.contacts)))
    if (assignments.length === 0) return toStage(event)
    const updated = one<ApplicationEvent>(db.prepare(`UPDATE application_events SET ${assignments.join(', ')}
        WHERE id = ?
        RETURNING *`), ...params, eventId)
    if (!updated) throw new Error(`event ${eventId} not found`)
    touchApplication(db, event.application_id, nowIso())
    return toStage(updated)
  })
}

export function deleteStage(db: Db, eventId: number): Stage {
  return transaction(db, () => {
    const event = getStageEvent(db, eventId)
    db.prepare('DELETE FROM application_events WHERE id = ?').run(eventId)
    revertRemovedEvent(db, event)
    return toStage(event)
  })
}

/** How many days after today the dashboard lists upcoming interview rounds for. */
export const UPCOMING_INTERVIEW_DAYS = 14

export type UpcomingWhen = 'today' | 'tomorrow' | 'later'

export interface UpcomingInterview {
  id: number
  application: { id: number; company: string; title: string }
  stage_type: InterviewStage
  scheduled_at: string
  when: UpcomingWhen
}

interface UpcomingRow {
  id: number
  application_id: number
  company: string
  title: string
  stage_type: InterviewStage
  scheduled_at: string
}

const isBareDate = (value: string) => value.length === ISO_DATE_LENGTH

/** A bare date is that day's local midnight; a timestamp without a zone is read in this computer's time zone. */
function localInstant(value: string): number {
  if (!isBareDate(value)) return new Date(value).getTime()
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year!, month! - 1, day).getTime()
}

const localDay = (value: string) => (isBareDate(value) ? value : localDate(new Date(value)))

const daysAfter = (now: Date, days: number) => localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days))

const roundPlaceholders = INTERVIEW_STAGES.map(() => '?').join(', ')
const closedPlaceholders = TERMINAL_STATUSES.map(() => '?').join(', ')

/**
 * Interview rounds of open applications scheduled from the start of `now`'s local day through the end of the day
 * UPCOMING_INTERVIEW_DAYS later, soonest first.
 */
export function listUpcomingInterviews(db: Db, now: Date = new Date()): UpcomingInterview[] {
  const today = localDate(now)
  const tomorrow = daysAfter(now, 1)
  const last = daysAfter(now, UPCOMING_INTERVIEW_DAYS)
  const floor = new Date(now.getTime() - 2 * MS_PER_DAY).toISOString().slice(0, ISO_DATE_LENGTH)
  const rows = db.prepare(`SELECT e.id, e.application_id, e.stage_type, e.scheduled_at,
      COALESCE(a.company_override, p.company) AS company, COALESCE(a.title_override, p.title) AS title
    FROM application_events e
    JOIN applications a ON a.id = e.application_id
    JOIN postings p ON p.id = a.posting_id
    WHERE e.kind IS NULL AND e.to_status = 'interviewing' AND e.stage_type IN (${roundPlaceholders})
      AND e.scheduled_at >= ? AND (e.outcome IS NULL OR e.outcome != ?)
      AND a.deleted_at IS NULL AND a.status NOT IN (${closedPlaceholders})`)
    .all(...INTERVIEW_STAGES, floor, CANCELLED_OUTCOME, ...TERMINAL_STATUSES) as UpcomingRow[]
  return rows
    .map((row) => ({ row, day: localDay(row.scheduled_at), at: localInstant(row.scheduled_at) }))
    .filter(({ day, at }) => !Number.isNaN(at) && day >= today && day <= last)
    .sort((a, b) => a.at - b.at || a.row.id - b.row.id)
    .map(({ row, day }) => ({
      id: row.id,
      application: { id: row.application_id, company: row.company, title: row.title },
      stage_type: row.stage_type,
      scheduled_at: row.scheduled_at,
      when: day === today ? 'today' : day === tomorrow ? 'tomorrow' : 'later',
    }))
}
