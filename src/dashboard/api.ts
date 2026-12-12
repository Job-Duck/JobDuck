import { chmodSync, existsSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { z } from 'zod'
import {
  DocumentPathError, DocumentRejectedError, JOB_DESCRIPTION_FILE, JOB_DESCRIPTION_MAX_BYTES, applicationDocuments, applicationFolder,
  attachJobDescription, resolveDocumentPath,
} from '../engine/applications/documents'
import { DuplicateApplicationError, MANUAL_STATUSES, createManualApplication } from '../engine/applications/manual'
import { pendingGroups, RESOLVE_PENDING_TARGET, resolvePending } from '../engine/applications/pending'
import { PENDING_ACTIONS } from '../engine/applications/pending-reasons'
import { listApplicationDocuments } from '../engine/db/application-documents'
import { getPosting } from '../engine/db/postings'
import { BYTES_PER_MIB } from '../engine/common/bytes'
import { CURRENT_CV_ID, UPLOADED_CV_PREFIX, approvalRequired, currentCvView, cvList, cvSummary, cvView, listUploadedResumes } from '../engine/cv/view'
import { CvDocumentError } from '../engine/cv/document'
import { approveCv, clearBaseCv, CvNotBaseable, CvNotFound, saveCvEdit, setBaseCv } from '../engine/db/cvs'
import { RevisionConflict } from '../engine/common/files'
import { accountsStatus } from '../engine/settings/accounts'
import { readStoredSettings, writeSettings } from '../engine/settings/settings'
import { missingFields } from '../engine/profile/profile-fields'
import {
  APPLICATION_STATUSES, type ApplicationFields, PAY_FIELDS, PENDING_BLOCKER_ONLY_PENDING, PENDING_REASON_ONLY_PENDING,
  PENDING_REASON_REQUIRED, PendingBlockerSchema, PendingKeySchema, PendingReasonSchema, type PayField, TERMINAL_STATUSES, countAppliedToday, deleteEvent, getApplication,
  POSTING_STATUS_FILTERS, getApplicationWithPosting, getEvent, listApplicationsWithPostings, listEvents,
  POSTINGS_PAGE_MAX_LIMIT, listPostingsPage, setStatus, softDeleteApplication,
  type ApplicationWithPosting, updateApplicationFields, updateEvent,
} from '../engine/db/applications'
import { type Db, transaction } from '../engine/db/client'
import {
  CONTACT_CHANNELS, CONTACT_ORDERS, CONTACT_ROLES, CONTACT_STATUSES, type Contact, MAX_CONTACT_LIST_LIMIT, contactsForApplication, getContact,
  TIE_KINDS, WARMTH_ORDER, listContacts, logContactEvent, recordContact, setContactStatus, updateContact,
} from '../engine/db/contacts'
import {
  ContactsSchema, INTERVIEW_STAGES, OFFER_STAGES, STAGE_KINDS, STAGE_OUTCOMES, STAGE_TYPES, addStage, deleteStage,
  getStage, listStages, listUpcomingInterviews, updateStage,
} from '../engine/db/interviews'
import { followUpsDue } from '../engine/db/follow-ups'
import { listNeedsYou, markNeedsYouHandled } from '../engine/db/mail-threads'
import {
  DRAFT_SET_STATUSES, DraftNotFound, DraftSetClosed, commitDraftSet, deleteDraft, discardDraftSet, getDraftSet, listDraftSets,
  reorderDrafts, updateDraft,
} from '../engine/db/fact-drafts'
import {
  FACT_BASES, FACT_CATEGORIES, FACT_CONTENT_COLUMNS, FACT_CONFIDENCES, FACT_STATUSES, MAX_TAG_LENGTH, MAX_TAGS, SlugConflict, deleteFact,
  getFact, listFacts, updateFact,
} from '../engine/db/profile-facts'
import {
  OUTCOME_STATUSES, type Outcome, alreadyRecorded, confirmOutcome, dismissOutcome, getOutcome, isSignalKind, listOutcomes,
  matchOutcome, notAwaitingConfirm,
} from '../engine/db/outcomes'
import {
  addUserSkill, getSkill, listSkills, NewUserSkillSchema, SkillKeyConflict, SkillPatchSchema, updateSkill, withSkillYears,
} from '../engine/db/profile-skills'
import { SKILL_STATUSES } from '../engine/profile/profile-skill-schema'
import { readProfile, writeProfileFields } from '../engine/db/profile-store'
import { lastRun } from '../engine/db/scheduled-runs'
import { HTTP_BAD_REQUEST, HTTP_CONFLICT, HTTP_METHOD_NOT_ALLOWED, HTTP_NOT_FOUND, HTTP_OK } from '../engine/common/http-status'
import { IMPORT_EXTENSIONS } from '../engine/onboarding/ledger'
import { onboardingStatus, workspaceOf } from '../engine/onboarding/status'
import { PRIVATE_FILE_MODE, settingsPath } from '../engine/common/paths'
import { readSchedule } from '../engine/schedule/settings'
import { type LaunchExec, revealCommand } from './reveal'

export class ApiError extends Error {
  constructor(readonly status: number, message: string, readonly details: Record<string, unknown> = {}) {
    super(message)
  }
}

export const errorBody = (error: ApiError) => ({ error: error.message, ...error.details })

/** A route's answer that is a file on disk, served as is rather than as JSON. */
export class InlineFile {
  constructor(readonly path: string, readonly type: string, readonly name: string) {}
}

export interface ApiContext {
  db: Db
  home: string
  workspace?: string
  launch?: LaunchExec
  platform?: NodeJS.Platform
}

export interface ApiRequest {
  method: string
  path: string
  query: URLSearchParams
  body: unknown
}

export interface ApiResponse {
  status: number
  body: unknown
}

const CODE_MAX_LENGTH = 3
const TIMESTAMP_MAX_LENGTH = 40
const URL_MAX_LENGTH = 2048
const NOTE_MAX_LENGTH = 20_000
const OVERRIDE_MAX_LENGTH = 500
const PLACE_MAX_LENGTH = 200
const SEARCH_MAX_LENGTH = 200
const LIST_DEFAULT_LIMIT = 500
const LIST_MAX_LIMIT = 5000
const SLUG_MAX_LENGTH = 100
const LABEL_MAX_LENGTH = 200
const FACT_TEXT_MAX_LENGTH = 1000
const RATIONALE_MAX_LENGTH = 500
const REVISION_MAX_LENGTH = 64

const text = (max: number) => z.string().max(max).nullable().optional()
  .transform((value) => (typeof value === 'string' && value.trim() === '' ? null : value))

const code = (pattern: RegExp, message: string) => text(CODE_MAX_LENGTH).refine((value) => value == null || pattern.test(value), message)
const pay = z.number().int('must be a whole number').nonnegative('must be 0 or more').nullable().optional()

export const STALE_MESSAGE = 'changed since you opened it; reloaded'
const versioned = { expected_updated_at: z.string().max(TIMESTAMP_MAX_LENGTH).optional() }
const deleteSchema = z.object(versioned).strict()

const patchSchema = z.object({
  ...versioned,
  status: z.enum(APPLICATION_STATUSES).optional(),
  pending_reason: PendingReasonSchema.optional(),
  pending_blocker: PendingBlockerSchema.optional(),
  pending_key: PendingKeySchema.optional(),
  occurred_at: z.string().max(TIMESTAMP_MAX_LENGTH).optional(),
  note: text(NOTE_MAX_LENGTH),
  title_override: text(OVERRIDE_MAX_LENGTH),
  company_override: text(OVERRIDE_MAX_LENGTH),
  location_override: text(OVERRIDE_MAX_LENGTH),
  state_override: text(PLACE_MAX_LENGTH),
  city_override: text(PLACE_MAX_LENGTH),
  currency: code(/^[A-Za-z]{3}$/, 'must be a 3-letter currency code')
    .transform((value) => (typeof value === 'string' ? value.toUpperCase() : value)),
  country_override: code(/^[A-Z]{2}$/, 'must be 2 uppercase letters (ISO country code)'),
  ...Object.fromEntries(PAY_FIELDS.map((key) => [key, pay])) as Record<PayField, typeof pay>,
}).strict()
  .refine((input) => input.status !== 'pending' || input.pending_reason !== undefined,
    { message: PENDING_REASON_REQUIRED, path: ['pending_reason'] })
  .refine((input) => input.pending_reason === undefined || input.status === 'pending',
    { message: PENDING_REASON_ONLY_PENDING, path: ['pending_reason'] })
  .refine((input) => (input.pending_blocker === undefined && input.pending_key === undefined) || input.status === 'pending',
    { message: PENDING_BLOCKER_ONLY_PENDING, path: ['pending_blocker'] })

const PENDING_RESOLVE_MAX_IDS = 5000
const resolvePendingSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(PENDING_RESOLVE_MAX_IDS).optional(),
  blocker: PendingBlockerSchema.optional(),
  key: PendingKeySchema.optional(),
  action: z.enum(PENDING_ACTIONS),
  note: z.string().trim().min(1).max(NOTE_MAX_LENGTH).optional(),
}).strict()
  .refine((input) => (input.ids === undefined) !== (input.blocker === undefined), { message: RESOLVE_PENDING_TARGET, path: ['ids'] })

const stageFields = {
  scheduled_at: z.string().max(TIMESTAMP_MAX_LENGTH).nullable().optional()
    .transform((value) => (typeof value === 'string' && value.trim() === '' ? null : value)),
  outcome: z.enum(STAGE_OUTCOMES).nullable().optional(),
  note: text(NOTE_MAX_LENGTH),
  contacts: ContactsSchema.optional(),
}

const addStageSchema = z.object({
  ...versioned,
  kind: z.enum(STAGE_KINDS),
  stage_type: z.enum(STAGE_TYPES),
  ...stageFields,
}).strict()

const stagePatchSchema = z.object({ ...versioned, stage_type: z.enum(STAGE_TYPES).optional(), ...stageFields }).strict()

const eventPatchSchema = z.object({ ...versioned, occurred_at: z.string().max(TIMESTAMP_MAX_LENGTH).optional(), note: text(NOTE_MAX_LENGTH) }).strict()

export const OCCURRED_AT_REQUIRED = 'occurred_at is required when changing status'
const UNDATED_STATUSES: readonly string[] = ['pending', 'no_response']

const matchSchema = z.object({ application_id: z.number().int().positive() }).strict()

const listQuerySchema = z.object({
  status: z.enum(APPLICATION_STATUSES).optional(),
  q: z.string().max(SEARCH_MAX_LENGTH).optional(),
  limit: z.coerce.number().int().min(1).max(LIST_MAX_LIMIT).optional(),
})

const postingsQuerySchema = z.object({
  status: z.enum(POSTING_STATUS_FILTERS).optional(),
  limit: z.coerce.number().int().min(1).max(POSTINGS_PAGE_MAX_LIMIT).optional(),
  offset: z.coerce.number().int().min(0).optional(),
})

const factsQuerySchema = z.object({ status: z.enum(FACT_STATUSES).optional() })

const factText = (max: number) => z.string().max(max).nullable().optional()
const factTags = z.array(z.string().max(MAX_TAG_LENGTH)).max(MAX_TAGS).optional()

const factPatchSchema = z.object({
  ...versioned,
  status: z.enum(FACT_STATUSES).optional(),
  slug: factText(SLUG_MAX_LENGTH),
  company: factText(LABEL_MAX_LENGTH),
  role: factText(LABEL_MAX_LENGTH),
  project: z.string().max(LABEL_MAX_LENGTH).optional(),
  category: z.enum(FACT_CATEGORIES).optional(),
  action: z.string().max(FACT_TEXT_MAX_LENGTH).optional(),
  outcome: factText(FACT_TEXT_MAX_LENGTH),
  metrics: factText(FACT_TEXT_MAX_LENGTH),
  skills: factTags,
  tools: factTags,
  basis: z.enum(FACT_BASES).optional(),
  confidence: z.enum(FACT_CONFIDENCES).nullable().optional(),
  rationale: factText(RATIONALE_MAX_LENGTH),
  sort_order: z.number().int().optional(),
}).strict()

const draftSetsQuerySchema = z.object({ status: z.enum(DRAFT_SET_STATUSES).optional() })
const draftPatchSchema = factPatchSchema
  .pick(Object.fromEntries(FACT_CONTENT_COLUMNS.map((column) => [column, true])) as Record<(typeof FACT_CONTENT_COLUMNS)[number], true>)
  .extend({ selected: z.boolean().optional() })
  .strict()
const draftOrderSchema = z.object({ ids: z.array(z.number().int().positive()) }).strict()

const skillsQuerySchema = z.object({ status: z.enum(SKILL_STATUSES).optional() })
const skillPatchSchema = SkillPatchSchema.extend(versioned).strict()
const contactsQuerySchema = z.object({
  status: z.enum(CONTACT_STATUSES).optional(),
  channel: z.enum(CONTACT_CHANNELS).optional(),
  role: z.enum(CONTACT_ROLES).optional(),
  company: z.string().max(LABEL_MAX_LENGTH).optional(),
  application_id: z.coerce.number().int().positive().optional(),
  order: z.enum(CONTACT_ORDERS).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_CONTACT_LIST_LIMIT).optional(),
  offset: z.coerce.number().int().min(0).optional(),
}).strict()

const contactStatusSchema = z.object({ status: z.enum(CONTACT_STATUSES), note: text(NOTE_MAX_LENGTH) }).strict()

export const DASHBOARD_CONTACT_EVENT_KINDS = ['sent', 'reply', 'connected', 'note'] as const

const contactDetails = {
  role: z.enum(CONTACT_ROLES).optional(),
  application_id: z.number().int().positive().nullable().optional(),
  profile_url: text(URL_MAX_LENGTH),
  email: text(LABEL_MAX_LENGTH),
  channel: z.enum(CONTACT_CHANNELS).nullable().optional(),
}

const createContactSchema = z.object({
  name: z.string().max(LABEL_MAX_LENGTH),
  company: z.string().max(LABEL_MAX_LENGTH),
  ...contactDetails,
  note: text(NOTE_MAX_LENGTH),
}).strict()

const contactPatchSchema = z.object({
  name: z.string().max(LABEL_MAX_LENGTH).optional(),
  company: z.string().max(LABEL_MAX_LENGTH).optional(),
  title: text(LABEL_MAX_LENGTH),
  degree: z.number().int().nullable().optional(),
  department: text(LABEL_MAX_LENGTH),
  team: text(LABEL_MAX_LENGTH),
  ...contactDetails,
}).strict()

const contactEventSchema = z.object({
  kind: z.enum(DASHBOARD_CONTACT_EVENT_KINDS),
  body: text(NOTE_MAX_LENGTH),
  channel: z.enum(CONTACT_CHANNELS).nullable().optional(),
  occurred_at: z.string().max(TIMESTAMP_MAX_LENGTH).optional(),
}).strict()

const outcomesQuerySchema = z.object({ status: z.enum(OUTCOME_STATUSES).optional() })

const profileSchema = z.object({
  fields: z.record(z.string(), z.unknown()),
  revision: z.string().max(REVISION_MAX_LENGTH).optional(),
}).strict()

const settingsSchema = z.object({ settings: z.unknown(), revision: z.string().max(REVISION_MAX_LENGTH).optional() }).strict()

export const INBOX_PATH = '/api/inbox'
export const INBOX_EXTENSIONS = IMPORT_EXTENSIONS
const INBOX_MAX_FILE_MIB = 15
export const INBOX_MAX_FILE_BYTES = INBOX_MAX_FILE_MIB * BYTES_PER_MIB
export const INBOX_MAX_NAME_BYTES = 255
const INBOX_JSON_OVERHEAD_BYTES = 4096
const BASE64_BYTES_PER_GROUP = 3
const BASE64_CHARS_PER_GROUP = 4
const base64Length = (bytes: number) => Math.ceil(bytes / BASE64_BYTES_PER_GROUP) * BASE64_CHARS_PER_GROUP
export const INBOX_MAX_BODY_BYTES = base64Length(INBOX_MAX_FILE_BYTES) + INBOX_JSON_OVERHEAD_BYTES

const base64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/, 'must be base64').min(1, 'file is empty')

const inboxSchema = z.object({ name: z.string().max(INBOX_MAX_NAME_BYTES), data: base64 }).strict()

export const APPLICATIONS_PATH = '/api/applications'
const FORM_FIELDS_MAX_BYTES = BYTES_PER_MIB
export const APPLICATION_MAX_BODY_BYTES = base64Length(JOB_DESCRIPTION_MAX_BYTES) + FORM_FIELDS_MAX_BYTES
export const URL_OR_PDF_REQUIRED = 'add the job URL or a job description PDF; one of them is needed'
export const PDF_REQUIRED = 'the job description must be a .pdf file'

/** Request bodies larger than the default limit, by path. */
export const BODY_LIMITS: Record<string, number> = {
  [INBOX_PATH]: INBOX_MAX_BODY_BYTES,
  [APPLICATIONS_PATH]: APPLICATION_MAX_BODY_BYTES,
}

const createApplicationSchema = z.object({
  company: z.string().max(OVERRIDE_MAX_LENGTH).nullable().optional(),
  title: z.string().max(OVERRIDE_MAX_LENGTH).nullable().optional(),
  url: z.string().max(URL_MAX_LENGTH).nullable().optional(),
  pdf: z.object({ name: z.string().max(INBOX_MAX_NAME_BYTES), base64 }).strict().nullable().optional(),
  status: z.enum(MANUAL_STATUSES).default('applied'),
  applied_at: z.string().max(TIMESTAMP_MAX_LENGTH).nullable().optional(),
  note: z.string().max(NOTE_MAX_LENGTH).nullable().optional(),
}).strict()

function inboxName(raw: string): string {
  const name = basename(raw.replace(/\\/g, '/')).trim()
  // eslint-disable-next-line no-control-regex -- the check exists to refuse control characters in file names
  if (name === '' || name.startsWith('.') || /[\x00-\x1f]/.test(name)) throw new ApiError(HTTP_BAD_REQUEST, `invalid file name: ${raw}`)
  if (Buffer.byteLength(name) > INBOX_MAX_NAME_BYTES) throw new ApiError(HTTP_BAD_REQUEST, `file name is longer than ${INBOX_MAX_NAME_BYTES} bytes`)
  const extension = extname(name).toLowerCase()
  if (!(INBOX_EXTENSIONS as readonly string[]).includes(extension)) {
    throw new ApiError(HTTP_BAD_REQUEST, `unsupported file type ${extension || '(none)'}; use ${INBOX_EXTENSIONS.join(', ')}`)
  }
  return name
}

function saveToInbox(workspace: string | undefined, body: unknown) {
  const inbox = workspace === undefined ? undefined : join(workspace, 'inbox')
  if (inbox === undefined || !existsSync(inbox)) throw new ApiError(HTTP_CONFLICT, 'this workspace has no inbox/ folder')
  const input = parse(inboxSchema, body ?? {})
  const name = inboxName(input.name)
  const bytes = Buffer.from(input.data, 'base64')
  const extension = extname(name)
  const stem = name.slice(0, name.length - extension.length)
  for (let n = 0; ; n++) {
    const candidate = n === 0 ? name : `${stem}-${n}${extension}`
    const path = join(inbox, candidate)
    try {
      writeFileSync(path, bytes, { mode: PRIVATE_FILE_MODE, flag: 'wx' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw error
    }
    chmodSync(path, PRIVATE_FILE_MODE)
    return { path, name: candidate }
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new ApiError(HTTP_BAD_REQUEST, issue ? `${issue.path.join('.') || 'body'}: ${issue.message}` : 'invalid request')
  }
  return result.data
}

const queryObject = (query: URLSearchParams) =>
  Object.fromEntries([...query.entries()].filter(([, value]) => value !== ''))

function requireApplication(db: Db, id: number) {
  const row = getApplicationWithPosting(db, id)
  if (!row) throw new ApiError(HTTP_NOT_FOUND, `application ${id} not found`)
  return row
}

function summary(db: Db) {
  const rows = db.prepare('SELECT status, COUNT(*) AS n FROM applications WHERE deleted_at IS NULL GROUP BY status')
    .all() as { status: string; n: number }[]
  const counts = Object.fromEntries(APPLICATION_STATUSES.map((status) => [status, 0])) as Record<string, number>
  for (const row of rows) counts[row.status] = Number(row.n)
  const needs = db.prepare("SELECT COUNT(*) AS n FROM outcomes WHERE status = 'needs_match'").get() as { n: number }
  return { counts, needs_match: Number(needs.n), applied_today: countAppliedToday(db) }
}

function parseCandidates(value: string | null): unknown[] {
  if (value === null) return []
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

const withCandidates = (outcome: Outcome) => ({ ...outcome, candidates: parseCandidates(outcome.candidates) })

function autoApplyInterviewSignals(home: string): boolean {
  try {
    return readStoredSettings(settingsPath(home)).settings.track.auto_apply_interview_signals
  } catch {
    return false
  }
}

function checkVersion(row: { updated_at: string }, expected: string | undefined) {
  if (expected !== undefined && expected !== row.updated_at) throw new ApiError(HTTP_CONFLICT, STALE_MESSAGE)
}

function currentApplication(db: Db, id: number, expected: string | undefined) {
  const current = getApplication(db, id)
  if (!current) throw new ApiError(HTTP_NOT_FOUND, `application ${id} not found`)
  checkVersion(current, expected)
  return current
}

const PATCH_STATUS_KEYS: readonly string[] = ['status', 'pending_reason', 'pending_blocker', 'pending_key', 'occurred_at']

function pendingGroupsView(db: Db, home: string) {
  const stores = { profile: readProfile(db).profile, settings: readStoredSettings(settingsPath(home)).settings }
  return { groups: pendingGroups(db, stores) }
}

function resolvePendingFromDashboard(db: Db, body: unknown) {
  const input = parse(resolvePendingSchema, body ?? {})
  return saving(() => resolvePending(db, { ...input, source: 'dashboard' }))
}

function patchApplication(db: Db, id: number, body: unknown) {
  const { expected_updated_at: expected, ...input } = parse(patchSchema, body ?? {})
  return transaction(db, () => {
    const current = currentApplication(db, id, expected)
    const changing = input.status !== undefined
      && (input.status !== current.status || (input.status === 'pending' && (input.pending_reason !== current.pending_reason
        || (input.pending_blocker !== undefined && input.pending_blocker !== current.pending_blocker)
        || (input.pending_key !== undefined && input.pending_key !== current.pending_key))))
    if (changing && !UNDATED_STATUSES.includes(input.status!) && input.occurred_at === undefined) throw new ApiError(HTTP_BAD_REQUEST, OCCURRED_AT_REQUIRED)
    const fields = Object.fromEntries(Object.entries(input)
      .filter(([key, value]) => !PATCH_STATUS_KEYS.includes(key)
        && !(key === 'note' && changing) && value !== undefined)) as ApplicationFields
    if (Object.keys(fields).length > 0) saving(() => updateApplicationFields(db, id, fields))
    if (changing && input.status !== undefined) {
      const { status, pending_reason: pendingReason, pending_blocker: pendingBlocker, pending_key: pendingKey, occurred_at: occurredAt } = input
      saving(() => setStatus(db, id, status, {
        source: 'dashboard', pendingReason, pendingBlocker, pendingKey, occurredAt, note: input.note ?? undefined,
      }))
    }
    return requireApplication(db, id)
  })
}

function deleteApplication(db: Db, id: number, body: unknown) {
  const { expected_updated_at: expected } = parse(deleteSchema, body ?? {})
  return transaction(db, () => {
    currentApplication(db, id, expected)
    softDeleteApplication(db, id)
    return { ok: true }
  })
}

function requireStage(db: Db, id: number) {
  try {
    return getStage(db, id)
  } catch (error) {
    if (error instanceof Error && 'code' in error) throw error
    throw new ApiError(HTTP_NOT_FOUND, `stage ${id} not found`)
  }
}

function postStage(db: Db, id: number, body: unknown) {
  const input = parse(addStageSchema, body ?? {})
  return transaction(db, () => {
    currentApplication(db, id, input.expected_updated_at)
    return saving(() => addStage(db, id, {
      kind: input.kind, stageType: input.stage_type, scheduledAt: input.scheduled_at, outcome: input.outcome,
      note: input.note, contacts: input.contacts, source: 'dashboard',
    }))
  })
}

function patchStage(db: Db, id: number, body: unknown) {
  const input = parse(stagePatchSchema, body ?? {})
  return transaction(db, () => {
    currentApplication(db, requireStage(db, id).application_id, input.expected_updated_at)
    return saving(() => updateStage(db, id, {
      stageType: input.stage_type, scheduledAt: input.scheduled_at, outcome: input.outcome, note: input.note,
      contacts: input.contacts,
    }))
  })
}

function removeStage(db: Db, id: number, body: unknown) {
  const { expected_updated_at: expected } = parse(deleteSchema, body ?? {})
  return transaction(db, () => {
    currentApplication(db, requireStage(db, id).application_id, expected)
    return deleteStage(db, id)
  })
}

function requireEvent(db: Db, id: number) {
  const event = getEvent(db, id)
  if (!event) throw new ApiError(HTTP_NOT_FOUND, `event ${id} not found`)
  return event
}

function patchEvent(db: Db, id: number, body: unknown) {
  const { expected_updated_at: expected, occurred_at: occurredAt, note } = parse(eventPatchSchema, body ?? {})
  return transaction(db, () => {
    currentApplication(db, requireEvent(db, id).application_id, expected)
    return saving(() => updateEvent(db, id, { occurredAt, note }))
  })
}

function removeEvent(db: Db, id: number, body: unknown) {
  const { expected_updated_at: expected } = parse(deleteSchema, body ?? {})
  return transaction(db, () => {
    currentApplication(db, requireEvent(db, id).application_id, expected)
    return saving(() => deleteEvent(db, id))
  })
}

function requireFact(db: Db, id: number) {
  const fact = getFact(db, id)
  if (!fact) throw new ApiError(HTTP_NOT_FOUND, `fact ${id} not found`)
  return fact
}

function patchFact(db: Db, id: number, body: unknown) {
  const { expected_updated_at: expected, ...input } = parse(factPatchSchema, body ?? {})
  return transaction(db, () => {
    checkVersion(requireFact(db, id), expected)
    return saving(() => updateFact(db, id, input))
  })
}

function removeFact(db: Db, id: number, body: unknown) {
  const { expected_updated_at: expected } = parse(deleteSchema, body ?? {})
  return transaction(db, () => {
    checkVersion(requireFact(db, id), expected)
    return deleteFact(db, id)
  })
}

function patchSkill(db: Db, id: number, body: unknown) {
  const { expected_updated_at: expected, ...input } = parse(skillPatchSchema, body ?? {})
  return transaction(db, () => {
    const skill = getSkill(db, id)
    if (!skill) throw new ApiError(HTTP_NOT_FOUND, `skill ${id} not found`)
    checkVersion(skill, expected)
    return { skill: saving(() => updateSkill(db, id, input)) }
  })
}

function profileView(db: Db, home: string) {
  const { profile, revision } = readProfile(db)
  return {
    fields: profile,
    missing_fields: missingFields(profile, readStoredSettings(settingsPath(home)).settings),
    revision,
  }
}

function settingsFileView(home: string) {
  return { ...readStoredSettings(settingsPath(home)), path: settingsPath(home) }
}

/** Read-only: the `[schedule]` settings (with the host a run would use) and the latest scheduled run, or null. */
function scheduleView(db: Db, home: string, workspace: string | undefined) {
  return { settings: readSchedule(home, workspace ?? workspaceOf(home)), last_run: lastRun(db) ?? null }
}

function saving<T>(fn: () => T): T {
  try {
    return fn()
  } catch (error) {
    if (error instanceof RevisionConflict || error instanceof SlugConflict || error instanceof SkillKeyConflict) throw new ApiError(HTTP_CONFLICT, error.message)
    if (error instanceof Error && !(error instanceof ApiError) && !('code' in error)) throw new ApiError(HTTP_BAD_REQUEST, error.message)
    throw error
  }
}

function drafting<T>(fn: () => T): T {
  return saving(() => {
    try {
      return fn()
    } catch (error) {
      if (error instanceof DraftNotFound) throw new ApiError(HTTP_NOT_FOUND, error.message)
      if (error instanceof DraftSetClosed) throw new ApiError(HTTP_CONFLICT, error.message)
      throw error
    }
  })
}

function requireDraftSet(db: Db, id: number) {
  const set = getDraftSet(db, id)
  if (!set) throw new ApiError(HTTP_NOT_FOUND, `draft set ${id} not found`)
  return set
}

/** Adds the linked application's company and title, null when it has none or it was deleted. */
function withApplications<T extends Contact>(db: Db, contacts: T[]) {
  const names = new Map<number, { company: string; title: string } | null>()
  const nameOf = (id: number) => {
    if (!names.has(id)) {
      const row = getApplicationWithPosting(db, id)
      names.set(id, row ? { company: row.company, title: row.title } : null)
    }
    return names.get(id) ?? null
  }
  return contacts.map((contact) => {
    const name = contact.application_id === null ? null : nameOf(contact.application_id)
    return { ...contact, application_company: name?.company ?? null, application_title: name?.title ?? null }
  })
}

function contactsView(db: Db, home: string, query: URLSearchParams) {
  const filter = parse(contactsQuerySchema, queryObject(query))
  return {
    accounts: accountsStatus(readStoredSettings(settingsPath(home)).settings).network,
    contacts: withApplications(db, listContacts(db, { limit: MAX_CONTACT_LIST_LIMIT, ...filter })),
    statuses: CONTACT_STATUSES,
    roles: CONTACT_ROLES,
    channels: CONTACT_CHANNELS,
    orders: CONTACT_ORDERS,
    warmths: WARMTH_ORDER,
    tie_kinds: TIE_KINDS,
  }
}

function requireContact(db: Db, id: number) {
  const contact = getContact(db, id)
  if (!contact) throw new ApiError(HTTP_NOT_FOUND, `contact ${id} not found`)
  const [withApplication] = withApplications(db, [contact])
  return withApplication!
}

function putContactStatus(db: Db, id: number, body: unknown) {
  const { status, note } = parse(contactStatusSchema, body ?? {})
  return transaction(db, () => {
    requireContact(db, id)
    setContactStatus(db, id, status, note, 'dashboard')
    return requireContact(db, id)
  })
}

/** Saves a contact the user typed in; one whose profile_url or email is already saved is refused with its id. */
function createContactFromDashboard(db: Db, body: unknown) {
  const { note, ...fields } = parse(createContactSchema, body ?? {})
  return transaction(db, () => {
    const { contact, created } = saving(() => recordContact(db, fields, 'dashboard'))
    if (!created) {
      throw new ApiError(HTTP_CONFLICT, `contact ${contact.id} already has that profile_url or email`, { existing_contact_id: contact.id })
    }
    if (note?.trim()) logContactEvent(db, contact.id, { kind: 'note', body: note, source: 'dashboard' })
    return { id: contact.id, contact: requireContact(db, contact.id) }
  })
}

function patchContact(db: Db, id: number, body: unknown) {
  const fields = parse(contactPatchSchema, body ?? {})
  return transaction(db, () => {
    requireContact(db, id)
    saving(() => updateContact(db, id, fields))
    return requireContact(db, id)
  })
}

/** A sent the user logs here is theirs: the agent's daily cap and one-intro rule never refuse it. */
function postContactEvent(db: Db, id: number, body: unknown) {
  const { kind, body: text, channel, occurred_at: occurredAt } = parse(contactEventSchema, body ?? {})
  return transaction(db, () => {
    requireContact(db, id)
    saving(() => logContactEvent(db, id, { kind, body: text, channel, occurredAt, source: 'dashboard' }))
    return requireContact(db, id)
  })
}

const workspaceFor = (ctx: ApiContext) => ctx.workspace ?? workspaceOf(ctx.home)

const withDocuments = (ctx: ApiContext, row: ApplicationWithPosting) =>
  ({ ...row, documents: applicationDocuments(ctx.db, workspaceFor(ctx), row.id) })

function attachUndoable(workspace: string, db: Db, application: ApplicationWithPosting, bytes: Uint8Array, name: string) {
  const folder = resolve(workspace, ...applicationFolder(application.company, application.id).split('/'))
  const folderExisted = existsSync(folder)
  try {
    return attachJobDescription(db, workspace, application.id, bytes, name)
  } catch (error) {
    if (!folderExisted) rmSync(folder, { recursive: true, force: true })
    if (error instanceof DocumentRejectedError) throw new ApiError(HTTP_BAD_REQUEST, error.message)
    throw error
  }
}

const creating = <T>(fn: () => T): T => saving(() => {
  try {
    return fn()
  } catch (error) {
    if (error instanceof DuplicateApplicationError) {
      throw new ApiError(HTTP_CONFLICT, error.message, { existing_application_id: error.applicationId })
    }
    throw error
  }
})

/** Saves an application the user typed in, then its job description; a failed attach undoes both. */
function createApplicationFromDashboard(ctx: ApiContext, body: unknown) {
  const input = parse(createApplicationSchema, body ?? {})
  const url = input.url?.trim() || undefined
  if (url === undefined && !input.pdf) throw new ApiError(HTTP_BAD_REQUEST, URL_OR_PDF_REQUIRED)
  if (input.pdf && extname(input.pdf.name).toLowerCase() !== '.pdf') throw new ApiError(HTTP_BAD_REQUEST, PDF_REQUIRED)
  const pdf = input.pdf ? { bytes: Buffer.from(input.pdf.base64, 'base64'), name: input.pdf.name } : undefined
  const workspace = workspaceFor(ctx)
  return transaction(ctx.db, () => {
    const { application, reopened } = creating(() => createManualApplication(ctx.db, {
      company: input.company ?? undefined, title: input.title ?? undefined, url, status: input.status,
      appliedAt: input.applied_at ?? undefined, note: input.note ?? undefined,
    }, { reapplyAfterDays: readStoredSettings(settingsPath(ctx.home)).settings.apply.reapply_after_days }))
    if (pdf) attachUndoable(workspace, ctx.db, application, pdf.bytes, pdf.name)
    return { id: application.id, created: !reopened, reopened, application: withDocuments(ctx, application) }
  })
}

/** The job description's absolute path, only when it is a file inside the workspace's applications/ folder. */
function jobDescriptionFile(ctx: ApiContext, id: number): string {
  requireApplication(ctx.db, id)
  const stored = listApplicationDocuments(ctx.db, id).find((document) => document.kind === 'job_description')
  if (!stored) throw new ApiError(HTTP_NOT_FOUND, `application ${id} has no job description`)
  let path: string
  try {
    path = resolveDocumentPath(workspaceFor(ctx), stored.path)
  } catch (error) {
    if (error instanceof DocumentPathError) throw new ApiError(HTTP_NOT_FOUND, error.message)
    throw error
  }
  if (!existsSync(path) || !statSync(path).isFile()) throw new ApiError(HTTP_NOT_FOUND, `the job description file is missing; expected ${path}`)
  return path
}

function revealJobDescription(ctx: ApiContext, id: number) {
  const path = jobDescriptionFile(ctx, id)
  if (!ctx.launch) throw new Error('this dashboard has no way to open the file manager')
  ctx.launch(revealCommand(path, ctx.platform ?? process.platform))
  return { ok: true, path }
}

/** One saved CV with the posting it was tailored for and whether the user must approve it before it is submitted. */
function requireCvView(ctx: ApiContext, id: number) {
  const view = cvView(ctx.db, ctx.workspace ?? workspaceOf(ctx.home), id)
  if (!view) throw new ApiError(HTTP_NOT_FOUND, `CV ${id} not found`)
  const posting = view.cv.posting_id === null ? undefined : getPosting(ctx.db, view.cv.posting_id)
  const approveTailoredCv = readStoredSettings(settingsPath(ctx.home)).settings.apply.approve_tailored_cv
  return {
    ...view,
    posting: posting ? { id: posting.id, title: posting.title, company: posting.company } : null,
    approval_required: approvalRequired(view.cv, approveTailoredCv),
  }
}

const logToStderr = (message: string) => {
  process.stderr.write(`[jobduck] ${message}\n`)
}

const UPLOADED_CV_PATH = new RegExp(`^/api/cvs/${UPLOADED_CV_PREFIX}([^/]+)$`)
const headerSafeName = (name: string) => name.replace(/[^\x20-\x7e]|["\\]/g, '_')

/** An uploaded resume by its ledger SHA-256; the file served is one the inbox scan found, never a path from the request. */
function uploadedCvFile(ctx: ApiContext, req: ApiRequest): InlineFile {
  const sha256 = UPLOADED_CV_PATH.exec(req.path)?.[1] ?? ''
  const resume = listUploadedResumes(ctx.home, workspaceFor(ctx), logToStderr).find((candidate) => candidate.sha256 === sha256)
  if (!resume) throw new ApiError(HTTP_NOT_FOUND, `no uploaded CV in inbox/ has SHA-256 ${sha256}`)
  return new InlineFile(resume.absolute_path, resume.type, headerSafeName(resume.name))
}

const CV_EDITS_PATH = /^\/api\/cvs\/(.+)\/edits$/
const cvEditSchema = z.object({ document: z.unknown() }).strict()

/** Saves the dashboard's edit of a CV as a new CV, its parent the CV edited; an uploaded resume is a file and cannot be edited. */
function saveCvEditFromDashboard(ctx: ApiContext, req: ApiRequest) {
  const target = CV_EDITS_PATH.exec(req.path)?.[1] ?? ''
  if (target.startsWith(UPLOADED_CV_PREFIX)) {
    throw new ApiError(HTTP_BAD_REQUEST, 'an uploaded CV is the original file and cannot be edited; edit a saved CV or the Current Profile')
  }
  const parentId = target === CURRENT_CV_ID ? CURRENT_CV_ID : /^\d+$/.test(target) ? Number(target) : null
  if (parentId === null) throw new ApiError(HTTP_NOT_FOUND, `CV ${target} not found`)
  const { document } = parse(cvEditSchema, req.body ?? {})
  try {
    const cv = saveCvEdit(ctx.db, parentId, { document, author: 'user' })
    return { id: cv.id, cv: cvSummary(cv) }
  } catch (error) {
    if (error instanceof CvNotFound) throw new ApiError(HTTP_NOT_FOUND, error.message)
    if (error instanceof CvDocumentError) throw new ApiError(HTTP_BAD_REQUEST, error.message)
    throw error
  }
}

const cvBaseSchema = z.object({ id: z.union([z.number().int().positive(), z.string().min(1)]) }).strict()

/** Marks the CV agents tailor from: a saved CV, or the Current Profile sealed first; an uploaded resume has no parts. */
function setBaseCvFromDashboard(ctx: ApiContext, req: ApiRequest) {
  const { id } = parse(cvBaseSchema, req.body ?? {})
  if (typeof id === 'string' && id.startsWith(UPLOADED_CV_PREFIX)) {
    throw new ApiError(HTTP_BAD_REQUEST, 'an uploaded CV has no parts to tailor from; mark a saved CV or the Current Profile as the Base CV')
  }
  if (typeof id === 'string' && id !== CURRENT_CV_ID) throw new ApiError(HTTP_NOT_FOUND, `CV ${id} not found`)
  try {
    return { cv: cvSummary(setBaseCv(ctx.db, id === CURRENT_CV_ID ? CURRENT_CV_ID : id)) }
  } catch (error) {
    if (error instanceof CvNotFound) throw new ApiError(HTTP_NOT_FOUND, error.message)
    if (error instanceof CvNotBaseable) throw new ApiError(HTTP_BAD_REQUEST, error.message)
    throw error
  }
}

function approveCvFromDashboard(ctx: ApiContext, id: number) {
  try {
    return { approval: approveCv(ctx.db, id) }
  } catch (error) {
    if (error instanceof CvNotFound) throw new ApiError(HTTP_NOT_FOUND, error.message)
    throw error
  }
}

const NEEDS_YOU_HANDLED_PATH = /^\/api\/needs-you\/([^/]+)\/handled$/

function markHandledFromDashboard(db: Db, req: ApiRequest) {
  const encoded = NEEDS_YOU_HANDLED_PATH.exec(req.path)?.[1] ?? ''
  let threadId: string
  try {
    threadId = decodeURIComponent(encoded)
  } catch {
    throw new ApiError(HTTP_BAD_REQUEST, `thread id ${encoded} is not valid URL encoding`)
  }
  if (!markNeedsYouHandled(db, threadId)) throw new ApiError(HTTP_NOT_FOUND, `no mail thread ${threadId} waits on you`)
  return { threads: listNeedsYou(db) }
}

type Handler = (ctx: ApiContext, req: ApiRequest, id: number) => unknown

const routes: { method: string; pattern: RegExp; handler: Handler }[] = [
  { method: 'GET', pattern: /^\/api\/profile$/, handler: ({ db, home }) => profileView(db, home) },
  {
    method: 'PUT', pattern: /^\/api\/profile$/,
    handler: ({ db, home }, req) => {
      const input = parse(profileSchema, req.body ?? {})
      saving(() => writeProfileFields(db, input))
      return profileView(db, home)
    },
  },
  { method: 'GET', pattern: /^\/api\/settings$/, handler: ({ home }) => settingsFileView(home) },
  {
    method: 'PUT', pattern: /^\/api\/settings$/,
    handler: ({ home }, req) => {
      const input = parse(settingsSchema, req.body ?? {})
      saving(() => writeSettings(input.settings, input.revision, settingsPath(home)))
      return settingsFileView(home)
    },
  },
  { method: 'POST', pattern: new RegExp(`^${INBOX_PATH}$`), handler: ({ workspace }, req) => saveToInbox(workspace, req.body) },
  {
    method: 'GET', pattern: /^\/api\/onboarding$/,
    handler: ({ db, home, workspace }) => onboardingStatus(db, home, workspace ?? workspaceOf(home)),
  },
  { method: 'GET', pattern: /^\/api\/summary$/, handler: ({ db }) => summary(db) },
  {
    method: 'GET', pattern: /^\/api\/statuses$/,
    handler: () => ({ statuses: APPLICATION_STATUSES, terminal: TERMINAL_STATUSES }),
  },
  {
    method: 'GET', pattern: /^\/api\/stage-types$/,
    handler: () => ({ interviewing: INTERVIEW_STAGES, offered: OFFER_STAGES, outcomes: STAGE_OUTCOMES }),
  },
  { method: 'GET', pattern: /^\/api\/follow-ups$/, handler: ({ db }) => followUpsDue(db) },
  { method: 'GET', pattern: /^\/api\/needs-you$/, handler: ({ db }) => ({ threads: listNeedsYou(db) }) },
  { method: 'POST', pattern: NEEDS_YOU_HANDLED_PATH, handler: ({ db }, req) => markHandledFromDashboard(db, req) },
  { method: 'GET', pattern: /^\/api\/interviews\/upcoming$/, handler: ({ db }) => ({ interviews: listUpcomingInterviews(db) }) },
  { method: 'GET', pattern: /^\/api\/schedule$/, handler: ({ db, home, workspace }) => scheduleView(db, home, workspace) },
  {
    method: 'GET', pattern: /^\/api\/applications$/,
    handler: (ctx, req) => listApplicationsWithPostings(ctx.db, { limit: LIST_DEFAULT_LIMIT, ...parse(listQuerySchema, queryObject(req.query)) })
      .map((row) => withDocuments(ctx, row)),
  },
  { method: 'POST', pattern: /^\/api\/applications$/, handler: (ctx, req) => createApplicationFromDashboard(ctx, req.body) },
  { method: 'GET', pattern: /^\/api\/applications\/pending$/, handler: ({ db, home }) => pendingGroupsView(db, home) },
  {
    method: 'POST', pattern: /^\/api\/applications\/pending\/resolve$/,
    handler: ({ db }, req) => resolvePendingFromDashboard(db, req.body),
  },
  {
    method: 'GET', pattern: /^\/api\/postings$/,
    handler: ({ db }, req) => listPostingsPage(db, parse(postingsQuerySchema, queryObject(req.query))),
  },
  {
    method: 'GET', pattern: /^\/api\/applications\/(\d+)$/,
    handler: (ctx, _req, id) => ({
      application: withDocuments(ctx, requireApplication(ctx.db, id)), events: listEvents(ctx.db, id), stages: listStages(ctx.db, id),
      contacts: contactsForApplication(ctx.db, id),
    }),
  },
  {
    method: 'GET', pattern: /^\/api\/applications\/(\d+)\/documents\/job_description$/,
    handler: (ctx, _req, id) => new InlineFile(jobDescriptionFile(ctx, id), 'application/pdf', JOB_DESCRIPTION_FILE),
  },
  {
    method: 'POST', pattern: /^\/api\/applications\/(\d+)\/documents\/job_description\/reveal$/,
    handler: (ctx, _req, id) => revealJobDescription(ctx, id),
  },
  { method: 'POST', pattern: /^\/api\/applications\/(\d+)\/stages$/, handler: ({ db }, req, id) => postStage(db, id, req.body) },
  { method: 'PATCH', pattern: /^\/api\/stages\/(\d+)$/, handler: ({ db }, req, id) => patchStage(db, id, req.body) },
  { method: 'DELETE', pattern: /^\/api\/stages\/(\d+)$/, handler: ({ db }, req, id) => removeStage(db, id, req.body) },
  { method: 'PATCH', pattern: /^\/api\/events\/(\d+)$/, handler: ({ db }, req, id) => patchEvent(db, id, req.body) },
  { method: 'DELETE', pattern: /^\/api\/events\/(\d+)$/, handler: ({ db }, req, id) => removeEvent(db, id, req.body) },
  {
    method: 'PATCH', pattern: /^\/api\/applications\/(\d+)$/,
    handler: (ctx, req, id) => withDocuments(ctx, patchApplication(ctx.db, id, req.body)),
  },
  {
    method: 'DELETE', pattern: /^\/api\/applications\/(\d+)$/,
    handler: ({ db }, req, id) => deleteApplication(db, id, req.body),
  },
  { method: 'GET', pattern: /^\/api\/cvs$/, handler: (ctx) => ({ cvs: cvList(ctx.db, ctx.home, workspaceFor(ctx), logToStderr) }) },
  { method: 'GET', pattern: /^\/api\/cvs\/current$/, handler: ({ db }) => currentCvView(db) },
  { method: 'GET', pattern: UPLOADED_CV_PATH, handler: (ctx, req) => uploadedCvFile(ctx, req) },
  { method: 'GET', pattern: /^\/api\/cvs\/(\d+)$/, handler: (ctx, _req, id) => requireCvView(ctx, id) },
  { method: 'POST', pattern: CV_EDITS_PATH, handler: (ctx, req) => saveCvEditFromDashboard(ctx, req) },
  { method: 'PUT', pattern: /^\/api\/cvs\/base$/, handler: (ctx, req) => setBaseCvFromDashboard(ctx, req) },
  { method: 'DELETE', pattern: /^\/api\/cvs\/base$/, handler: ({ db }) => { clearBaseCv(db); return { cv: null } } },
  { method: 'POST', pattern: /^\/api\/cvs\/(\d+)\/approve$/, handler: (ctx, _req, id) => approveCvFromDashboard(ctx, id) },
  {
    method: 'GET', pattern: /^\/api\/profile-facts$/,
    handler: ({ db }, req) => ({ facts: listFacts(db, parse(factsQuerySchema, queryObject(req.query))) }),
  },
  { method: 'PATCH', pattern: /^\/api\/profile-facts\/(\d+)$/, handler: ({ db }, req, id) => patchFact(db, id, req.body) },
  { method: 'DELETE', pattern: /^\/api\/profile-facts\/(\d+)$/, handler: ({ db }, req, id) => removeFact(db, id, req.body) },
  { method: 'GET', pattern: /^\/api\/contacts$/, handler: ({ db, home }, req) => contactsView(db, home, req.query) },
  { method: 'POST', pattern: /^\/api\/contacts$/, handler: ({ db }, req) => createContactFromDashboard(db, req.body) },
  { method: 'GET', pattern: /^\/api\/contacts\/(\d+)$/, handler: ({ db }, _req, id) => requireContact(db, id) },
  { method: 'PATCH', pattern: /^\/api\/contacts\/(\d+)$/, handler: ({ db }, req, id) => patchContact(db, id, req.body) },
  { method: 'POST', pattern: /^\/api\/contacts\/(\d+)\/events$/, handler: ({ db }, req, id) => postContactEvent(db, id, req.body) },
  { method: 'PUT', pattern: /^\/api\/contacts\/(\d+)\/status$/, handler: ({ db }, req, id) => putContactStatus(db, id, req.body) },
  {
    method: 'GET', pattern: /^\/api\/fact-drafts$/,
    handler: ({ db }, req) => ({ sets: listDraftSets(db, parse(draftSetsQuerySchema, queryObject(req.query))) }),
  },
  { method: 'GET', pattern: /^\/api\/fact-drafts\/(\d+)$/, handler: ({ db }, _req, id) => ({ set: requireDraftSet(db, id) }) },
  {
    method: 'PATCH', pattern: /^\/api\/fact-drafts\/drafts\/(\d+)$/,
    handler: ({ db }, req, id) => ({ draft: drafting(() => updateDraft(db, id, parse(draftPatchSchema, req.body ?? {}))) }),
  },
  {
    method: 'DELETE', pattern: /^\/api\/fact-drafts\/drafts\/(\d+)$/,
    handler: ({ db }, _req, id) => ({ deleted: drafting(() => deleteDraft(db, id)) }),
  },
  {
    method: 'POST', pattern: /^\/api\/fact-drafts\/(\d+)\/reorder$/,
    handler: ({ db }, req, id) => ({ set: drafting(() => reorderDrafts(db, id, parse(draftOrderSchema, req.body ?? {}).ids)) }),
  },
  { method: 'POST', pattern: /^\/api\/fact-drafts\/(\d+)\/commit$/, handler: ({ db }, _req, id) => drafting(() => commitDraftSet(db, id)) },
  {
    method: 'POST', pattern: /^\/api\/fact-drafts\/(\d+)\/discard$/,
    handler: ({ db }, _req, id) => ({ set: drafting(() => discardDraftSet(db, id)) }),
  },
  {
    method: 'GET', pattern: /^\/api\/skills$/,
    handler: ({ db, home }, req) => ({
      skills: withSkillYears(listSkills(db, parse(skillsQuerySchema, queryObject(req.query))), {
        mode: readStoredSettings(settingsPath(home)).settings.apply.skill_years,
        yearsExperience: readProfile(db).profile.years_experience,
        today: new Date(),
      }),
    }),
  },
  {
    method: 'POST', pattern: /^\/api\/skills$/,
    handler: ({ db }, req) => ({ skill: saving(() => addUserSkill(db, parse(NewUserSkillSchema, req.body ?? {}))) }),
  },
  { method: 'PATCH', pattern: /^\/api\/skills\/(\d+)$/, handler: ({ db }, req, id) => patchSkill(db, id, req.body) },
  {
    method: 'GET', pattern: /^\/api\/outcomes$/,
    handler: ({ db }, req) => listOutcomes(db, parse(outcomesQuerySchema, queryObject(req.query))).map(withCandidates),
  },
  {
    method: 'POST', pattern: /^\/api\/outcomes\/(\d+)\/match$/,
    handler: ({ db, home }, req, id) => {
      const { application_id } = parse(matchSchema, req.body ?? {})
      return transaction(db, () => {
        const outcome = getOutcome(db, id)
        if (!outcome) throw new ApiError(HTTP_NOT_FOUND, `outcome ${id} not found`)
        if (!getApplication(db, application_id)) throw new ApiError(HTTP_NOT_FOUND, `application ${application_id} not found`)
        const signal = isSignalKind(outcome.kind)
        if (signal && outcome.status === 'matched') throw new ApiError(HTTP_CONFLICT, alreadyRecorded(id))
        return matchOutcome(db, id, application_id, { source: 'dashboard', autoConfirm: signal && autoApplyInterviewSignals(home) })
      })
    },
  },
  {
    method: 'POST', pattern: /^\/api\/outcomes\/(\d+)\/confirm$/,
    handler: ({ db }, _req, id) => transaction(db, () => {
      const outcome = getOutcome(db, id)
      if (!outcome) throw new ApiError(HTTP_NOT_FOUND, `outcome ${id} not found`)
      if (outcome.status !== 'awaiting_confirm' || outcome.application_id === null) throw new ApiError(HTTP_CONFLICT, notAwaitingConfirm(id))
      if (!getApplication(db, outcome.application_id)) throw new ApiError(HTTP_NOT_FOUND, `application ${outcome.application_id} not found`)
      return confirmOutcome(db, id, { source: 'dashboard' })
    }),
  },
  {
    method: 'POST', pattern: /^\/api\/outcomes\/(\d+)\/dismiss$/,
    handler: ({ db }, _req, id) => transaction(db, () => {
      if (!getOutcome(db, id)) throw new ApiError(HTTP_NOT_FOUND, `outcome ${id} not found`)
      return dismissOutcome(db, id)
    }),
  },
]

export function handleApi(ctx: ApiContext, req: ApiRequest): ApiResponse {
  const matching = routes.filter((route) => route.pattern.test(req.path))
  if (matching.length === 0) return { status: HTTP_NOT_FOUND, body: { error: 'not found' } }
  const route = matching.find((candidate) => candidate.method === req.method)
  if (!route) return { status: HTTP_METHOD_NOT_ALLOWED, body: { error: 'method not allowed' } }
  const id = Number(route.pattern.exec(req.path)?.[1] ?? 0)
  try {
    return { status: HTTP_OK, body: route.handler(ctx, req, id) }
  } catch (error) {
    if (error instanceof ApiError) return { status: error.status, body: errorBody(error) }
    throw error
  }
}
