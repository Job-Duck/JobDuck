import { z } from 'zod'
import { formatIssues } from '../common/zod'
import { type Db, nowIso, one, transaction } from './client'
import { defaultCvId, getCv } from './cvs'
import { checkEventDate, eventDateMessage, ISO_DATE_LENGTH, isEventDate } from './dates'
import { localDate, MS_PER_DAY } from '../common/time'
import type { FollowUpKind } from './follow-ups'
import {
  ANSWER_BLOCKER, defaultPendingBlocker, PENDING_BLOCKER_CODES, type PendingBlocker,
} from '../applications/pending-reasons'

export const APPLICATION_STATUSES = [
  'saved', 'pending', 'applied', 'interviewing', 'offered',
  'accepted', 'deny_by_employer', 'deny_by_candidate', 'no_response',
] as const
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number]

export const TERMINAL_STATUSES = ['accepted', 'deny_by_employer', 'deny_by_candidate', 'no_response'] as const
/** Closed statuses that free their posting for a new application once the reapply window has passed; accepted never does. */
export const REOPENING_STATUSES = ['deny_by_employer', 'deny_by_candidate', 'no_response'] as const
export const EVENT_SOURCES = ['agent', 'dashboard', 'sync', 'user'] as const
export type EventSource = (typeof EVENT_SOURCES)[number]

export const isTerminal = (status: ApplicationStatus) => (TERMINAL_STATUSES as readonly string[]).includes(status)
const isUnsubmitted = (status: ApplicationStatus) => status === 'saved' || status === 'pending'
/** Closed statuses that do not imply the application was submitted: the candidate dropping it before submitting. */
export const UNSUBMITTED_CLOSE_STATUSES = ['deny_by_candidate'] as const
const closesUnsubmitted = (from: ApplicationStatus, to: ApplicationStatus) =>
  isUnsubmitted(from) && (UNSUBMITTED_CLOSE_STATUSES as readonly string[]).includes(to)
const meansSubmitted = (from: ApplicationStatus, to: ApplicationStatus) => !isUnsubmitted(to) && !closesUnsubmitted(from, to)

export const STATUS_RANK: Record<ApplicationStatus, number> = {
  saved: 0, pending: 0, applied: 1, interviewing: 2, offered: 3,
  accepted: 4, deny_by_employer: 4, deny_by_candidate: 4, no_response: 4,
}
export const UNDO_LATEST_ONLY = 'only the latest status entry can be undone'

export const PENDING_REASON_MAX = 500
export const PENDING_REASON_REQUIRED = 'pending_reason is required when status is pending'
export const PENDING_REASON_ONLY_PENDING = 'pending_reason is only kept while status is pending'
export const PendingReasonSchema = z.string().trim()
  .min(1, PENDING_REASON_REQUIRED)
  .max(PENDING_REASON_MAX, `pending_reason must be at most ${PENDING_REASON_MAX} characters`)

export const PENDING_KEY_MAX = 100
export const PENDING_BLOCKER_REQUIRED = 'pending_blocker is required when status is pending'
export const PENDING_BLOCKER_ONLY_PENDING = 'pending_blocker and pending_key are only kept while status is pending'
export const PENDING_KEY_REQUIRED = `pending_key is required when pending_blocker is ${ANSWER_BLOCKER}`
export const PendingBlockerSchema = z.enum(PENDING_BLOCKER_CODES)
export const PendingKeySchema = z.string().trim()
  .min(1, 'pending_key must not be empty')
  .max(PENDING_KEY_MAX, `pending_key must be at most ${PENDING_KEY_MAX} characters`)

export interface PendingInput {
  pendingReason?: string | null
  pendingBlocker?: string | null
  pendingKey?: string | null
}

export interface PendingState {
  pending_reason: string | null
  pending_blocker: PendingBlocker | null
  pending_key: string | null
}

const NOT_PENDING: PendingState = { pending_reason: null, pending_blocker: null, pending_key: null }

const given = (value: string | null | undefined): value is string => value !== undefined && value !== null

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new Error(formatIssues(parsed.error))
  return parsed.data
}

/**
 * The pending columns a status change stores: the reason, blocker and key of a pending one (the blocker defaults from
 * the reason when the caller names none, and `answer` needs its key), all null for any other status.
 */
export function checkPending(status: ApplicationStatus, input: PendingInput): PendingState {
  if (status !== 'pending') {
    if (given(input.pendingReason)) throw new Error(PENDING_REASON_ONLY_PENDING)
    if (given(input.pendingBlocker) || given(input.pendingKey)) throw new Error(PENDING_BLOCKER_ONLY_PENDING)
    return NOT_PENDING
  }
  if (!given(input.pendingReason)) throw new Error(PENDING_REASON_REQUIRED)
  const reason = parseOrThrow(PendingReasonSchema, input.pendingReason)
  const blocker = given(input.pendingBlocker) ? parseOrThrow(PendingBlockerSchema, input.pendingBlocker) : defaultPendingBlocker(reason)
  const key = given(input.pendingKey) ? parseOrThrow(PendingKeySchema, input.pendingKey) : null
  if (blocker === ANSWER_BLOCKER && key === null) throw new Error(PENDING_KEY_REQUIRED)
  return { pending_reason: reason, pending_blocker: blocker, pending_key: key }
}

export interface Application {
  id: number
  posting_id: number
  status: ApplicationStatus
  pending_reason: string | null
  pending_blocker: PendingBlocker | null
  pending_key: string | null
  applied_at: string | null
  closed_at: string | null
  closed_by: string | null
  note: string | null
  extracted: string | null
  title_override: string | null
  company_override: string | null
  location_override: string | null
  salary_min: number | null
  salary_max: number | null
  salary_offered: number | null
  rsu: number | null
  options: number | null
  bonus: number | null
  sign_on: number | null
  relocation_fee: number | null
  currency: string | null
  country_override: string | null
  state_override: string | null
  city_override: string | null
  match_score: number | null
  salary_asked: number | null
  salary_asked_currency: string | null
  poor_fit_reason: string | null
  cv_id: number
  applied_via: string | null
  approval: string | null
  approved_at: string | null
  confirmation_url: string | null
  confirmation_ref: string | null
  reapplied_from: number | null
  created_at: string
  updated_at: string
  deleted_at: string | null
}

export interface ApplicationEvent {
  id: number
  application_id: number
  from_status: ApplicationStatus | null
  to_status: ApplicationStatus
  note: string | null
  source: EventSource
  metadata: string | null
  stage_type: string | null
  scheduled_at: string | null
  outcome: string | null
  occurred_at: string | null
  kind: FollowUpKind | null
  round_id: number | null
  created_at: string
}

export interface CreateApplicationInput extends PendingInput {
  postingId: number
  status?: ApplicationStatus
  source?: EventSource
  appliedAt?: string
  note?: string
  extracted?: unknown
  closedBy?: string
  asked?: AskedFields
  /** The CV submitted; the newest original CV when omitted, or a new one from the current profile blocks. */
  cvId?: number
  submission?: SubmissionFields
  /** One creation event straight to the status, instead of a saved event followed by the move. */
  singleEvent?: boolean
}

export interface SetStatusOptions extends PendingInput {
  source?: EventSource
  note?: string
  closedBy?: string
  metadata?: unknown
  occurredAt?: string
}

export interface EventPatch {
  occurredAt?: string
  note?: string | null
}

const toJson = (value: unknown) => (value === undefined || value === null ? null : JSON.stringify(value))

function insertEvent(db: Db, applicationId: number, from: ApplicationStatus | null, to: ApplicationStatus,
  source: EventSource, note: string | null, metadata: unknown, createdAt: string, occurredAt: string | null = null): void {
  db.prepare(`INSERT INTO application_events
      (application_id, from_status, to_status, note, source, metadata, occurred_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(applicationId, from, to, note, source, toJson(metadata), occurredAt, createdAt)
}

function isReapplyEvent(event: ApplicationEvent): boolean {
  if (event.metadata === null) return false
  try {
    const parsed: unknown = JSON.parse(event.metadata)
    return typeof parsed === 'object' && parsed !== null && (parsed as { reapply?: unknown }).reapply === true
  } catch {
    return false
  }
}

/** Events of the current attempt only: a reapply starts a new attempt on the same application. */
const CURRENT_ATTEMPT = `id >= COALESCE((SELECT MAX(id) FROM application_events WHERE application_id = ? AND kind IS NULL
    AND CASE WHEN json_valid(metadata) THEN json_extract(metadata, '$.reapply') END = 1), 0)`

const hasEventTo = (db: Db, applicationId: number, status: ApplicationStatus) =>
  one(db.prepare(`SELECT 1 FROM application_events WHERE application_id = ? AND to_status = ? AND kind IS NULL
      AND ${CURRENT_ATTEMPT} LIMIT 1`), applicationId, status, applicationId) !== undefined

const latestEventId = (db: Db, applicationId: number, status?: ApplicationStatus) =>
  one<{ id: number | null }>(db.prepare(`SELECT MAX(id) AS id FROM application_events
      WHERE application_id = ? AND kind IS NULL AND (? IS NULL OR to_status = ?)`),
    applicationId, status ?? null, status ?? null)?.id ?? null

function checkForward(db: Db, current: Application, target: ApplicationStatus, note: string | undefined): void {
  const { id, status } = current
  if (isTerminal(status)) throw new Error(`application ${id} is closed (${status}); undo its latest entry instead`)
  const noteOnlyRepeat = isUnsubmitted(status) && note !== undefined && note.trim() !== ''
  if (target === status && target !== 'pending' && !noteOnlyRepeat) {
    throw new Error(`application ${id} is already ${status}; only a saved or pending one takes a repeat, with a note`)
  }
  if (STATUS_RANK[target] < STATUS_RANK[status]) {
    throw new Error(`cannot move application ${id} back from ${status} to ${target}; undo the later entry instead`)
  }
  if (target === 'applied' && hasEventTo(db, id, 'applied')) throw new Error(`application ${id} is already applied`)
}

export function getApplication(db: Db, id: number): Application | undefined {
  return one<Application>(db.prepare('SELECT * FROM applications WHERE id = ? AND deleted_at IS NULL'), id)
}

export function listEvents(db: Db, applicationId: number): ApplicationEvent[] {
  return db.prepare('SELECT * FROM application_events WHERE application_id = ? ORDER BY id')
    .all(applicationId) as ApplicationEvent[]
}

export function createApplication(db: Db, input: CreateApplicationInput): Application {
  const status = input.status ?? 'saved'
  const pending = checkPending(status, input)
  const asked = parseAskedFields(input.asked ?? {})
  const submission = parseSubmissionFields(input.submission ?? {})
  const source = input.source ?? 'agent'
  const now = nowIso()
  const note = input.note ?? null
  const terminal = isTerminal(status)
  const stored = [...ASKED_FIELDS, ...SUBMISSION_FIELDS] as const
  const storedValues = { ...asked, ...submission }
  return transaction(db, () => {
    const cvId = input.cvId === undefined ? defaultCvId(db) : requireCv(db, input.cvId)
    const saved = one<Application>(db.prepare(`INSERT INTO applications
        (posting_id, status, note, extracted, cv_id, ${stored.join(', ')}, created_at, updated_at)
        VALUES (?, 'saved', ?, ?, ?, ${stored.map(() => '?').join(', ')}, ?, ?)
        RETURNING *`),
      input.postingId, note, toJson(input.extracted), cvId,
      ...stored.map((key) => storedValues[key] ?? null), now, now)
    if (!saved) throw new Error('createApplication returned no row')
    if (status === 'saved') {
      insertEvent(db, saved.id, null, 'saved', source, note, undefined, now)
      return saved
    }
    const single = input.singleEvent === true
    if (!single) insertEvent(db, saved.id, null, 'saved', source, null, undefined, now)
    const row = one<Application>(db.prepare(`UPDATE applications
        SET status = ?, pending_reason = ?, pending_blocker = ?, pending_key = ?, applied_at = ?, closed_at = ?, closed_by = ?
        WHERE id = ?
        RETURNING *`),
      status, pending.pending_reason, pending.pending_blocker, pending.pending_key, isUnsubmitted(status) ? null : (input.appliedAt ?? now),
      terminal ? now : null, terminal ? (input.closedBy ?? source) : null, saved.id)
    if (!row) throw new Error(`application ${saved.id} not found`)
    const occurredAt = single && !isUnsubmitted(status) ? input.appliedAt : undefined
    insertEvent(db, row.id, single ? null : 'saved', status, source, note, undefined, now, occurredAt)
    return row
  })
}

/** A pending repeat that names no blocker rewords the reason and keeps the blocker and key it had. */
function keepBlockerOnReword(current: Application, checked: PendingState, options: PendingInput): PendingState {
  if (current.status !== 'pending' || checked.pending_blocker === null || given(options.pendingBlocker)) return checked
  if (current.pending_blocker === null || checked.pending_reason === null) return checked
  if (defaultPendingBlocker(checked.pending_reason) !== 'other') return checked
  return { ...checked, pending_blocker: current.pending_blocker, pending_key: current.pending_key }
}

export function setStatus(db: Db, id: number, status: ApplicationStatus, options: SetStatusOptions = {}): Application {
  const source = options.source ?? 'agent'
  const checked = checkPending(status, options)
  const occurredAt = options.occurredAt === undefined ? null : checkEventDate(options.occurredAt, 'occurred_at')
  return transaction(db, () => {
    const current = getApplication(db, id)
    if (!current) throw new Error(`application ${id} not found`)
    checkForward(db, current, status, options.note)
    const pending = keepBlockerOnReword(current, checked, options)
    const now = nowIso()
    const terminal = isTerminal(status)
    const appliedAt = current.applied_at ?? (meansSubmitted(current.status, status) ? (occurredAt ?? now) : null)
    const note = options.note ?? null
    const row = one<Application>(db.prepare(`UPDATE applications
        SET status = ?, pending_reason = ?, pending_blocker = ?, pending_key = ?, applied_at = ?, closed_at = ?, closed_by = ?,
          updated_at = ?,
          note = CASE WHEN ? IS NULL THEN note WHEN note IS NULL THEN ? ELSE note || char(10) || ? END
        WHERE id = ?
        RETURNING *`),
      status, pending.pending_reason, pending.pending_blocker, pending.pending_key, appliedAt, terminal ? (occurredAt ?? now) : null,
      terminal ? (options.closedBy ?? source) : null, now, note, note, note, id)
    if (!row) throw new Error(`application ${id} not found`)
    insertEvent(db, id, current.status, status, source, note, options.metadata, now, occurredAt)
    return row
  })
}

export function getEvent(db: Db, eventId: number): ApplicationEvent | undefined {
  return one<ApplicationEvent>(db.prepare(`SELECT e.* FROM application_events e
      JOIN applications a ON a.id = e.application_id
      WHERE e.id = ? AND a.deleted_at IS NULL`), eventId)
}

function requireEvent(db: Db, eventId: number): ApplicationEvent {
  const event = getEvent(db, eventId)
  if (!event) throw new Error(`event ${eventId} not found`)
  return event
}

export function updateEvent(db: Db, eventId: number, patch: EventPatch): ApplicationEvent {
  const occurredAt = patch.occurredAt === undefined ? undefined : checkEventDate(patch.occurredAt, 'occurred_at')
  return transaction(db, () => {
    const event = requireEvent(db, eventId)
    if (event.stage_type !== null) throw new Error(`event ${eventId} is an interview or offer stage; edit it as a stage`)
    const assignments: string[] = []
    const params: unknown[] = []
    if (occurredAt !== undefined) {
      assignments.push('occurred_at = ?')
      params.push(occurredAt)
    }
    if (patch.note !== undefined) {
      assignments.push('note = ?')
      params.push(patch.note)
    }
    if (assignments.length === 0) return event
    const updated = one<ApplicationEvent>(db.prepare(`UPDATE application_events SET ${assignments.join(', ')}
        WHERE id = ?
        RETURNING *`), ...params, eventId)
    if (!updated) throw new Error(`event ${eventId} not found`)
    const application = getApplication(db, event.application_id)
    if (!application) throw new Error(`application ${event.application_id} not found`)
    const syncApplied = occurredAt !== undefined && event.kind === null && event.to_status === 'applied'
    const syncClosed = occurredAt !== undefined && isTerminal(application.status) && event.to_status === application.status
      && latestEventId(db, application.id, application.status) === event.id
    db.prepare(`UPDATE applications
        SET applied_at = CASE WHEN ? THEN ? ELSE applied_at END,
          closed_at = CASE WHEN ? THEN ? ELSE closed_at END,
          updated_at = ?
        WHERE id = ?`)
      .run(syncApplied ? 1 : 0, occurredAt ?? null, syncClosed ? 1 : 0, occurredAt ?? null, nowIso(), application.id)
    return updated
  })
}

/** Closes a reopened application again with the previous attempt its reapply event kept. */
function revertReapply(db: Db, application: Application, removed: ApplicationEvent, now: string): void {
  const previous = (JSON.parse(removed.metadata ?? '{}') as { previous?: PreviousAttempt }).previous ?? {}
  const cvId = previous.cv_id !== undefined && getCv(db, previous.cv_id) ? previous.cv_id : application.cv_id
  db.prepare(`UPDATE applications
      SET status = ?, pending_reason = NULL, pending_blocker = NULL, pending_key = NULL, closed_at = ?, closed_by = ?, applied_at = ?,
        cv_id = ?,
        ${REAPPLY_RESET_FIELDS.map((field) => `${field} = ?`).join(', ')}, updated_at = ?
      WHERE id = ?`)
    .run(removed.from_status, previous.closed_at ?? now, previous.closed_by ?? removed.source, previous.applied_at ?? null,
      cvId, ...REAPPLY_RESET_FIELDS.map((field) => previous[field] ?? null), now, application.id)
}

/** Must run inside the transaction that removed the event. */
export function revertRemovedEvent(db: Db, removed: ApplicationEvent): void {
  const application = getApplication(db, removed.application_id)
  if (!application) throw new Error(`application ${removed.application_id} not found`)
  const now = nowIso()
  if (removed.from_status !== null && isTerminal(removed.from_status) && application.status === removed.to_status
    && isReapplyEvent(removed)) {
    revertReapply(db, application, removed, now)
    return
  }
  if (removed.from_status === null || application.status !== removed.to_status
    || hasEventTo(db, application.id, removed.to_status)) {
    db.prepare('UPDATE applications SET updated_at = ? WHERE id = ?').run(now, application.id)
    return
  }
  const from = removed.from_status !== removed.to_status ? removed.from_status
    : one<{ to_status: ApplicationStatus }>(db.prepare(`SELECT to_status FROM application_events
        WHERE application_id = ? AND kind IS NULL ORDER BY id DESC LIMIT 1`), application.id)?.to_status ?? 'saved'
  const status = from === 'pending' ? 'saved' : from
  const leavingTerminal = isTerminal(application.status) && !isTerminal(status)
  db.prepare(`UPDATE applications
      SET status = ?, pending_reason = NULL, pending_blocker = NULL, pending_key = NULL,
        closed_at = CASE WHEN ? THEN NULL ELSE closed_at END,
        closed_by = CASE WHEN ? THEN NULL ELSE closed_by END,
        applied_at = CASE WHEN ? THEN NULL ELSE applied_at END,
        updated_at = ?
      WHERE id = ?`)
    .run(status, leavingTerminal ? 1 : 0, leavingTerminal ? 1 : 0, status === 'saved' ? 1 : 0, now, application.id)
}

export function deleteEvent(db: Db, eventId: number): ApplicationEvent {
  return transaction(db, () => {
    const event = requireEvent(db, eventId)
    if (event.stage_type !== null || event.from_status === null || latestEventId(db, event.application_id) !== event.id) {
      throw new Error(UNDO_LATEST_ONLY)
    }
    db.prepare('DELETE FROM application_events WHERE id = ?').run(eventId)
    revertRemovedEvent(db, event)
    return event
  })
}

export interface ListApplicationsFilter {
  status?: ApplicationStatus | ApplicationStatus[]
  since?: string
}

export function listApplications(db: Db, filter: ListApplicationsFilter = {}): Application[] {
  const where = ['deleted_at IS NULL']
  const params: unknown[] = []
  const statuses = filter.status === undefined ? [] : [filter.status].flat()
  if (statuses.length > 0) {
    where.push(`status IN (${statuses.map(() => '?').join(', ')})`)
    params.push(...statuses)
  }
  if (filter.since !== undefined) {
    where.push('updated_at >= ?')
    params.push(filter.since)
  }
  return db.prepare(`SELECT * FROM applications WHERE ${where.join(' AND ')} ORDER BY updated_at DESC, id DESC`)
    .all(...params) as Application[]
}

/** The local calendar date an `applied_at` falls on: a bare date is that date, a timestamp is read in this computer's time zone. */
export const appliedLocalDate = (appliedAt: string): string =>
  appliedAt.length === ISO_DATE_LENGTH ? appliedAt : localDate(new Date(appliedAt))

/** A UTC date at least a day before any timestamp whose local date is `now`'s, so the query only narrows the rows. */
const appliedFloor = (now: Date) => new Date(now.getTime() - 2 * MS_PER_DAY).toISOString().slice(0, ISO_DATE_LENGTH)

/** Live applications submitted on `now`'s local date, by `applied_at`: a later edit never moves one into today. */
export function countAppliedToday(db: Db, now: Date = new Date()): number {
  const today = localDate(now)
  const rows = db.prepare('SELECT applied_at FROM applications WHERE deleted_at IS NULL AND applied_at >= ?')
    .all(appliedFloor(now)) as { applied_at: string }[]
  return rows.filter((row) => appliedLocalDate(row.applied_at) === today).length
}

export const PAY_FIELDS = [
  'salary_min', 'salary_max', 'salary_offered', 'rsu', 'options', 'bonus', 'sign_on', 'relocation_fee',
] as const
export type PayField = (typeof PAY_FIELDS)[number]
export const TEXT_FIELDS = [
  'note', 'title_override', 'company_override', 'location_override',
  'currency', 'country_override', 'state_override', 'city_override',
] as const
export type TextField = (typeof TEXT_FIELDS)[number]
export const ASKED_FIELDS = ['match_score', 'salary_asked', 'salary_asked_currency', 'poor_fit_reason'] as const
export const SUBMISSION_FIELDS = ['applied_via', 'approval', 'approved_at', 'confirmation_url', 'confirmation_ref'] as const
export type SubmissionField = (typeof SUBMISSION_FIELDS)[number]
export const EDITABLE_FIELDS = [...TEXT_FIELDS, ...PAY_FIELDS, ...ASKED_FIELDS, ...SUBMISSION_FIELDS, 'cv_id'] as const
export type EditableField = (typeof EDITABLE_FIELDS)[number]
export interface AskedFields {
  match_score?: number | null
  salary_asked?: number | null
  salary_asked_currency?: string | null
  poor_fit_reason?: string | null
}
export type SubmissionFields = Partial<Record<SubmissionField, string | null>>
export type ApplicationFields = Partial<Record<TextField, string | null> & Record<PayField, number | null>> & AskedFields
  & SubmissionFields & { cv_id?: number }

const CURRENCY_CODE_LENGTH = 3
export const MATCH_SCORE_MAX = 100

const pay = z.number().int('must be a whole number').nonnegative('must be 0 or more').nullable().optional()
const textField = z.string().nullable().optional()

export const MatchScoreSchema = z.number().int('must be a whole number')
  .min(0, 'must be 0 or more').max(MATCH_SCORE_MAX, `must be at most ${MATCH_SCORE_MAX}`)
export const CurrencyCodeSchema = z.string()
  .regex(new RegExp(`^[A-Z]{${CURRENCY_CODE_LENGTH}}$`), `must be a ${CURRENCY_CODE_LENGTH}-letter uppercase currency code`)

export const SUBMISSION_TEXT_MAX = 500
export const POOR_FIT_REASON_MAX = 500

const askedShape = {
  match_score: MatchScoreSchema.nullable().optional(),
  salary_asked: pay,
  salary_asked_currency: CurrencyCodeSchema.nullable().optional(),
  poor_fit_reason: z.string().trim().min(1, 'must not be empty; pass null to clear it').max(POOR_FIT_REASON_MAX)
    .nullable().optional(),
}
export const CONFIRMATION_URL_ERROR = 'must be an absolute http(s) URL'

const submissionText = z.string().trim().min(1, 'must not be empty').max(SUBMISSION_TEXT_MAX)
const submissionShape = {
  applied_via: submissionText.nullable().optional(),
  approval: submissionText.nullable().optional(),
  approved_at: z.string().refine(isEventDate, eventDateMessage('approved_at')).nullable().optional(),
  confirmation_url: z.url({ protocol: /^https?$/, error: CONFIRMATION_URL_ERROR }).nullable().optional(),
  confirmation_ref: submissionText.nullable().optional(),
}

function parseSubmissionFields(fields: SubmissionFields): SubmissionFields {
  const parsed = z.object(submissionShape).strict().safeParse(fields)
  if (!parsed.success) throw new Error(formatIssues(parsed.error))
  return parsed.data
}

function requireCv(db: Db, cvId: number): number {
  if (!getCv(db, cvId)) throw new Error(`CV ${cvId} not found; list them with list_cvs or save one with create_cv`)
  return cvId
}

function parseAskedFields(fields: AskedFields): AskedFields {
  const parsed = z.object(askedShape).strict().safeParse(fields)
  if (!parsed.success) throw new Error(formatIssues(parsed.error))
  return parsed.data
}

export const ApplicationFieldsSchema = z.object({
  ...Object.fromEntries(TEXT_FIELDS.map((key) => [key, textField])) as Record<TextField, typeof textField>,
  ...Object.fromEntries(PAY_FIELDS.map((key) => [key, pay])) as Record<PayField, typeof pay>,
  currency: z.string().length(CURRENCY_CODE_LENGTH, `must be a ${CURRENCY_CODE_LENGTH}-letter currency code`).nullable().optional(),
  country_override: z.string().regex(/^[A-Z]{2}$/, 'must be 2 uppercase letters (ISO country code)').nullable().optional(),
  ...askedShape,
  ...submissionShape,
  cv_id: z.number().int().positive().optional(),
}).strict()

export function updateApplicationFields(db: Db, id: number, fields: ApplicationFields): Application {
  const parsed = ApplicationFieldsSchema.safeParse(fields)
  if (!parsed.success) throw new Error(formatIssues(parsed.error))
  const valid = parsed.data as ApplicationFields
  const keys = EDITABLE_FIELDS.filter((key) => valid[key] !== undefined)
  const assignments = [...keys.map((key) => `${key} = ?`), 'updated_at = ?']
  return transaction(db, () => {
    if (valid.cv_id !== undefined) requireCv(db, valid.cv_id)
    const row = one<Application>(db.prepare(`UPDATE applications SET ${assignments.join(', ')}
        WHERE id = ? AND deleted_at IS NULL
        RETURNING *`),
      ...keys.map((key) => valid[key]), nowIso(), id)
    if (!row) throw new Error(`application ${id} not found`)
    return row
  })
}

export function softDeleteApplication(db: Db, id: number): boolean {
  const now = nowIso()
  const result = db.prepare('UPDATE applications SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
    .run(now, now, id)
  return Number(result.changes) > 0
}

/** The posting's newest application that is not deleted, open or closed. */
export function getLiveApplicationForPosting(db: Db, postingId: number): Application | undefined {
  return one<Application>(db.prepare('SELECT * FROM applications WHERE posting_id = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1'),
    postingId)
}

/**
 * Whether the role may be applied to again. reapply_after is absent while the application is open, the local date the
 * role opens again while a closed one is inside the window, and null once it is closed and free or closed as accepted.
 */
export interface ReapplyState {
  can_reapply: boolean
  reapply_after?: string | null
}

const isReopening = (status: ApplicationStatus) => (REOPENING_STATUSES as readonly string[]).includes(status)

/** When the event that moved the application to its closed status happened. */
function closingTime(db: Db, application: Application): string {
  const event = one<{ at: string }>(db.prepare(`SELECT COALESCE(occurred_at, created_at) AS at FROM application_events
      WHERE application_id = ? AND kind IS NULL AND to_status = ? ORDER BY id DESC LIMIT 1`), application.id, application.status)
  return event?.at ?? application.closed_at ?? application.updated_at
}

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, ISO_DATE_LENGTH)

export function reapplyState(db: Db, application: Application, reapplyAfterDays: number, now: Date = new Date()): ReapplyState {
  if (!isTerminal(application.status)) return { can_reapply: false }
  if (!isReopening(application.status)) return { can_reapply: false, reapply_after: null }
  const reopensOn = addDays(appliedLocalDate(closingTime(db, application)), reapplyAfterDays)
  return localDate(now) >= reopensOn ? { can_reapply: true, reapply_after: null } : { can_reapply: false, reapply_after: reopensOn }
}

export type PostingApplicationCheck =
  | { kind: 'new' }
  | { kind: 'reopen'; closed: Application }
  | { kind: 'blocked'; existing: Application; reapply: ReapplyState }

/** Whether the posting takes an application: none yet, its closed one reopened after the reapply window, or blocked. */
export function checkPostingApplication(db: Db, postingId: number, reapplyAfterDays: number, now: Date = new Date()): PostingApplicationCheck {
  const existing = getLiveApplicationForPosting(db, postingId)
  if (!existing) return { kind: 'new' }
  const reapply = reapplyState(db, existing, reapplyAfterDays, now)
  return reapply.can_reapply ? { kind: 'reopen', closed: existing } : { kind: 'blocked', existing, reapply }
}

/** The refusal for a closed application still inside its reapply window. */
export const reapplyFrozenMessage = (existing: Application, reopensOn: string) =>
  `application ${existing.id} on this posting closed as ${existing.status}; the role opens again on ${reopensOn} `
  + '([apply] reapply_after_days)'

export const REOPEN_STATUSES = ['saved', 'pending', 'applied'] as const satisfies readonly ApplicationStatus[]

export interface ReopenApplicationInput extends Omit<CreateApplicationInput, 'postingId' | 'status' | 'closedBy' | 'singleEvent'> {
  /** One of REOPEN_STATUSES; checked, so a caller may pass what it was given. */
  status: ApplicationStatus
  /** `[apply] reapply_after_days`. */
  reapplyAfterDays: number
  now?: Date
}

/** The per-attempt fields a reapply resets and its event keeps, so undoing it restores them. */
const REAPPLY_RESET_FIELDS = [...ASKED_FIELDS, ...SUBMISSION_FIELDS] as const
type PreviousAttempt = Partial<Record<(typeof REAPPLY_RESET_FIELDS)[number], string | number | null>> & {
  applied_at?: string | null
  cv_id?: number
  closed_at?: string | null
  closed_by?: string | null
}

/**
 * Applies again on a closed application's posting by reopening that same row, so a posting never has two; allowed only
 * once its reapply window has passed. The per-attempt fields start over as a new application would hold them, and one
 * event from the closed status keeps the previous attempt's, so undoing it closes the application again.
 */
export function reopenApplication(db: Db, id: number, input: ReopenApplicationInput): Application {
  const status = input.status
  if (!(REOPEN_STATUSES as readonly string[]).includes(status)) {
    throw new Error(`a reapply reopens as ${REOPEN_STATUSES.join(', ')}, got ${JSON.stringify(status)}`)
  }
  const pending = checkPending(status, input)
  const stored = { ...parseAskedFields(input.asked ?? {}), ...parseSubmissionFields(input.submission ?? {}) }
  const source = input.source ?? 'agent'
  const note = input.note ?? null
  return transaction(db, () => {
    const closed = getApplication(db, id)
    if (!closed) throw new Error(`application ${id} not found`)
    const state = reapplyState(db, closed, input.reapplyAfterDays, input.now)
    if (!state.can_reapply) {
      if (state.reapply_after) throw new Error(reapplyFrozenMessage(closed, state.reapply_after))
      throw new Error(`application ${id} is ${closed.status}; only one closed as ${REOPENING_STATUSES.join(', ')} can be reopened`)
    }
    const cvId = input.cvId === undefined ? defaultCvId(db) : requireCv(db, input.cvId)
    const now = nowIso()
    const previous: PreviousAttempt = {
      ...Object.fromEntries(REAPPLY_RESET_FIELDS.map((field) => [field, closed[field]])),
      applied_at: closed.applied_at, cv_id: closed.cv_id, closed_at: closed.closed_at, closed_by: closed.closed_by,
    }
    const row = one<Application>(db.prepare(`UPDATE applications
        SET status = ?, pending_reason = ?, pending_blocker = ?, pending_key = ?, applied_at = ?, closed_at = NULL,
          closed_by = NULL, cv_id = ?,
          ${REAPPLY_RESET_FIELDS.map((field) => `${field} = ?`).join(', ')},
          extracted = COALESCE(?, extracted), updated_at = ?,
          note = CASE WHEN ? IS NULL THEN note WHEN note IS NULL THEN ? ELSE note || char(10) || ? END
        WHERE id = ?
        RETURNING *`),
      status, pending.pending_reason, pending.pending_blocker, pending.pending_key,
      isUnsubmitted(status) ? null : (input.appliedAt ?? input.now?.toISOString() ?? now), cvId,
      ...REAPPLY_RESET_FIELDS.map((field) => stored[field] ?? null), toJson(input.extracted), now, note, note, note, id)
    if (!row) throw new Error(`application ${id} not found`)
    const occurredAt = isUnsubmitted(status) ? null : (input.appliedAt ?? null)
    insertEvent(db, id, closed.status, status, source, note, { reapply: true, previous }, now, occurredAt)
    return row
  })
}

export interface FindApplicationQuery {
  company?: string
  title?: string
}

function companyTitleFilter(query: FindApplicationQuery): { where: string[], params: unknown[] } {
  const where = ['a.deleted_at IS NULL']
  const params: unknown[] = []
  if (query.company !== undefined) {
    where.push('lower(COALESCE(a.company_override, p.company)) = lower(?)')
    params.push(query.company.trim())
  }
  if (query.title !== undefined) {
    where.push('lower(COALESCE(a.title_override, p.title)) = lower(?)')
    params.push(query.title.trim())
  }
  return { where, params }
}

export function findApplicationsByCompanyTitle(db: Db, query: FindApplicationQuery): Application[] {
  const { where, params } = companyTitleFilter(query)
  return db.prepare(`SELECT a.* FROM applications a JOIN postings p ON p.id = a.posting_id
      WHERE ${where.join(' AND ')} ORDER BY a.updated_at DESC, a.id DESC`)
    .all(...params) as Application[]
}

export function countOpenApplicationsByCompanyTitle(db: Db, query: FindApplicationQuery): number {
  const { where, params } = companyTitleFilter(query)
  where.push(`a.status NOT IN (${TERMINAL_STATUSES.map(() => '?').join(', ')})`)
  const row = db.prepare(`SELECT count(*) AS count FROM applications a JOIN postings p ON p.id = a.posting_id
      WHERE ${where.join(' AND ')}`)
    .get(...params, ...TERMINAL_STATUSES) as { count: number }
  return row.count
}

export interface ApplicationWithPosting extends Application {
  title: string
  company: string
  location: string | null
  url: string | null
  work_mode: string | null
  posting_title: string
  posting_company: string
  posting_location: string | null
  posting_country: string | null
  posting_state: string | null
  posting_city: string | null
  posting_pay_min: number | null
  posting_pay_max: number | null
  posting_pay_period: string | null
  posting_currency: string | null
  posting_pay_stated: number | null
  posting_resolved_at: string | null
}

export type ApplicationSummary = Pick<ApplicationWithPosting,
  'id' | 'status' | 'pending_reason' | 'pending_blocker' | 'pending_key' | 'title' | 'company' | 'location' | 'url' | 'applied_at' | 'closed_at' | 'updated_at' | 'note'
  | 'match_score' | 'salary_asked' | 'salary_asked_currency' | 'poor_fit_reason' | 'cv_id'>

export const summarizeApplication = (row: ApplicationWithPosting): ApplicationSummary => ({
  id: row.id, status: row.status, pending_reason: row.pending_reason, pending_blocker: row.pending_blocker,
  pending_key: row.pending_key, title: row.title, company: row.company, location: row.location, url: row.url,
  applied_at: row.applied_at, closed_at: row.closed_at, updated_at: row.updated_at, note: row.note,
  match_score: row.match_score, salary_asked: row.salary_asked, salary_asked_currency: row.salary_asked_currency,
  poor_fit_reason: row.poor_fit_reason, cv_id: row.cv_id,
})

export interface ListApplicationsWithPostingsFilter extends ListApplicationsFilter {
  q?: string
  limit?: number
  /** Leaves out rows in this status whose note contains this text. */
  excludeNoted?: { status: ApplicationStatus; noteContains: string }
}

const JOINED_SELECT = `SELECT a.*,
    COALESCE(a.title_override, p.title) AS title,
    COALESCE(a.company_override, p.company) AS company,
    COALESCE(a.location_override, p.location) AS location,
    p.url AS url, p.work_mode AS work_mode,
    p.title AS posting_title, p.company AS posting_company, p.location AS posting_location,
    p.country AS posting_country, p.state AS posting_state, p.city AS posting_city,
    p.pay_min AS posting_pay_min, p.pay_max AS posting_pay_max, p.pay_period AS posting_pay_period,
    p.currency AS posting_currency, p.pay_stated AS posting_pay_stated, p.resolved_at AS posting_resolved_at
  FROM applications a JOIN postings p ON p.id = a.posting_id`

export const APPLICATIONS_LIST_DEFAULT_LIMIT = 50
export const APPLICATIONS_LIST_MAX_LIMIT = 200

const likePattern = (q: string) => `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`

export function listApplicationsWithPostings(db: Db, filter: ListApplicationsWithPostingsFilter = {}): ApplicationWithPosting[] {
  const where = ['a.deleted_at IS NULL']
  const params: unknown[] = []
  const statuses = filter.status === undefined ? [] : [filter.status].flat()
  if (statuses.length > 0) {
    where.push(`a.status IN (${statuses.map(() => '?').join(', ')})`)
    params.push(...statuses)
  }
  if (filter.since !== undefined) {
    where.push('a.updated_at >= ?')
    params.push(filter.since)
  }
  const q = filter.q?.trim()
  if (q) {
    const columns = ['COALESCE(a.title_override, p.title)', 'COALESCE(a.company_override, p.company)',
      "COALESCE(a.location_override, p.location, '')"]
    where.push(`(${columns.map((column) => `LOWER(${column}) LIKE ? ESCAPE '\\'`).join(' OR ')})`)
    params.push(...columns.map(() => likePattern(q)))
  }
  if (filter.excludeNoted !== undefined) {
    where.push("NOT (a.status = ? AND INSTR(COALESCE(a.note, ''), ?) > 0)")
    params.push(filter.excludeNoted.status, filter.excludeNoted.noteContains)
  }
  params.push(filter.limit ?? APPLICATIONS_LIST_DEFAULT_LIMIT)
  return db.prepare(`${JOINED_SELECT} WHERE ${where.join(' AND ')} ORDER BY a.updated_at DESC, a.id DESC LIMIT ?`)
    .all(...params) as ApplicationWithPosting[]
}

export const NOT_APPLIED = 'not_applied'
export const POSTING_STATUS_FILTERS = [NOT_APPLIED, ...APPLICATION_STATUSES] as const
export type PostingStatusFilter = (typeof POSTING_STATUS_FILTERS)[number]

export interface PostingWithApplication {
  id: number
  title: string
  company: string
  location: string | null
  work_mode: string | null
  url: string | null
  posted_at: string | null
  created_at: string
  application_id: number | null
  application_status: ApplicationStatus | null
  applied_at: string | null
  resolved_at: string | null
  job_description_name: string | null
}

export interface ListPostingsWithApplicationsFilter {
  status?: PostingStatusFilter
  limit?: number
  offset?: number
}

const POSTINGS_LIST_DEFAULT_LIMIT = 500

const POSTINGS_FROM = `FROM postings p LEFT JOIN applications a ON a.id = (SELECT MAX(id) FROM applications
    WHERE posting_id = p.id AND deleted_at IS NULL)`
const JOB_DESCRIPTION_JOIN = "LEFT JOIN application_documents d ON d.application_id = a.id AND d.kind = 'job_description'"

function postingsWhere(status: PostingStatusFilter | undefined): { clause: string; params: unknown[] } {
  if (status === undefined) return { clause: '', params: [] }
  if (status === NOT_APPLIED) return { clause: 'WHERE a.id IS NULL', params: [] }
  return { clause: 'WHERE a.status = ?', params: [status] }
}

export function listPostingsWithApplications(db: Db, filter: ListPostingsWithApplicationsFilter = {}): PostingWithApplication[] {
  const { clause, params } = postingsWhere(filter.status)
  return db.prepare(`SELECT p.id, p.title, p.company, p.location, p.work_mode, p.url, p.posted_at, p.created_at,
      a.id AS application_id, a.status AS application_status, a.applied_at AS applied_at, p.resolved_at,
      COALESCE(d.original_name, d.path) AS job_description_name
    ${POSTINGS_FROM} ${JOB_DESCRIPTION_JOIN} ${clause}
    ORDER BY COALESCE(p.posted_at, p.created_at) DESC, p.id DESC LIMIT ? OFFSET ?`)
    .all(...params, filter.limit ?? POSTINGS_LIST_DEFAULT_LIMIT, filter.offset ?? 0) as PostingWithApplication[]
}

export const POSTINGS_PAGE_DEFAULT_LIMIT = 50
export const POSTINGS_PAGE_MAX_LIMIT = 200

export interface PostingsPage {
  postings: PostingWithApplication[]
  total: number
  limit: number
  offset: number
}

export function listPostingsPage(db: Db, filter: ListPostingsWithApplicationsFilter = {}): PostingsPage {
  const limit = Math.min(Math.max(Math.trunc(filter.limit ?? POSTINGS_PAGE_DEFAULT_LIMIT), 1), POSTINGS_PAGE_MAX_LIMIT)
  const offset = Math.max(Math.trunc(filter.offset ?? 0), 0)
  const { clause, params } = postingsWhere(filter.status)
  const total = one<{ total: number }>(db.prepare(`SELECT COUNT(*) AS total ${POSTINGS_FROM} ${clause}`), ...params)?.total ?? 0
  return { postings: listPostingsWithApplications(db, { status: filter.status, limit, offset }), total, limit, offset }
}

export function getApplicationWithPosting(db: Db, id: number): ApplicationWithPosting | undefined {
  return one<ApplicationWithPosting>(db.prepare(`${JOINED_SELECT} WHERE a.id = ? AND a.deleted_at IS NULL`), id)
}

export function getPostingDescription(db: Db, applicationId: number): string | null {
  const row = one<{ description: string | null }>(db.prepare(`SELECT p.description FROM applications a
      JOIN postings p ON p.id = a.posting_id WHERE a.id = ? AND a.deleted_at IS NULL`), applicationId)
  return row?.description ?? null
}
