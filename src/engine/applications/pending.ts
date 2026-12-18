import { type Application, type EventSource, getApplication, setStatus } from '../db/applications'
import { type Db, transaction } from '../db/client'
import { fieldValue, isAnswered, PROFILE_FIELDS } from '../profile/profile-fields'
import {
  ANSWER_BLOCKER, ANSWER_KEY_ALIASES, APPLY_ANSWERS_PREFIX, APPLY_CONSENTS_PREFIX, blockerAllows, CONSENT_GIVEN,
  PENDING_BLOCKERS, type PendingAction, type PendingBlocker, pendingBlockerLabel, READY_BLOCKER, RULE_ANSWERED_KEYS,
} from './pending-reasons'

export const PENDING_GROUP_COMPANIES_MAX = 10

export interface PendingGroup {
  blocker: PendingBlocker
  label: string
  key: string | null
  count: number
  ids: number[]
  /** Up to PENDING_GROUP_COMPANIES_MAX `Company — Title` lines, newest first. */
  companies: string[]
  sample_pending_reason: string
  actions: readonly PendingAction[]
  /** Answer groups only: the key now has a value, so they resume with no user step. */
  answered?: boolean
}

/** The stores an answer key is looked up in: the profile and the parsed settings.toml. */
export interface AnswerStores {
  profile: object
  settings: object
}

interface PendingRow {
  id: number
  pending_blocker: PendingBlocker
  pending_key: string | null
  pending_reason: string
  company: string
  title: string
}

const SETTINGS_STORE = 'settings'

function aliasAnswered(key: string, stores: AnswerStores): boolean {
  const target = Object.hasOwn(ANSWER_KEY_ALIASES, key) ? ANSWER_KEY_ALIASES[key] : undefined
  return target !== undefined && isAnswered(fieldValue(stores.settings, target))
}

function keyAnswered(key: string, stores: AnswerStores): boolean {
  if (RULE_ANSWERED_KEYS.has(key)) return true
  if (aliasAnswered(key, stores)) return true
  if (key.startsWith(APPLY_CONSENTS_PREFIX)) return fieldValue(stores.settings, key) === CONSENT_GIVEN
  const answerKey = key.startsWith(APPLY_ANSWERS_PREFIX) ? key.slice(APPLY_ANSWERS_PREFIX.length) : key
  const answers = fieldValue(stores.settings, APPLY_ANSWERS_PREFIX.slice(0, -1))
  const fieldStore = PROFILE_FIELDS.find((field) => field.key === key)?.store
  const inSettings = fieldStore === SETTINGS_STORE || key.startsWith(APPLY_ANSWERS_PREFIX)
  const fieldAnswer = fieldValue(inSettings ? stores.settings : stores.profile, key)
  const listedAnswer = answers !== null && typeof answers === 'object' ? (answers as Record<string, unknown>)[answerKey] : undefined
  return isAnswered(fieldAnswer) || isAnswered(listedAnswer)
}

const groupKey = (row: Pick<PendingRow, 'pending_blocker' | 'pending_key'>) => `${row.pending_blocker}\0${row.pending_key ?? ''}`
const blockerOrder = (blocker: PendingBlocker) => Object.keys(PENDING_BLOCKERS).indexOf(blocker)

/** Live pending applications grouped by (blocker, key), largest group first. */
export function pendingGroups(db: Db, stores: AnswerStores): PendingGroup[] {
  const rows = db.prepare(`SELECT a.id, a.pending_blocker, a.pending_key, a.pending_reason,
      COALESCE(a.company_override, p.company) AS company, COALESCE(a.title_override, p.title) AS title
    FROM applications a JOIN postings p ON p.id = a.posting_id
    WHERE a.status = 'pending' AND a.deleted_at IS NULL
    ORDER BY a.updated_at DESC, a.id DESC`).all() as PendingRow[]
  const groups = new Map<string, PendingGroup>()
  for (const row of rows) {
    const id = groupKey(row)
    let group = groups.get(id)
    if (!group) {
      group = {
        blocker: row.pending_blocker, label: pendingBlockerLabel(row.pending_blocker), key: row.pending_key, count: 0, ids: [],
        companies: [], sample_pending_reason: row.pending_reason, actions: PENDING_BLOCKERS[row.pending_blocker].actions,
        ...(row.pending_blocker === ANSWER_BLOCKER ? { answered: row.pending_key !== null && keyAnswered(row.pending_key, stores) } : {}),
      }
      groups.set(id, group)
    }
    group.count += 1
    group.ids.push(row.id)
    if (group.companies.length < PENDING_GROUP_COMPANIES_MAX) group.companies.push(`${row.company} — ${row.title}`)
  }
  return [...groups.values()].sort((a, b) => b.count - a.count || blockerOrder(a.blocker) - blockerOrder(b.blocker)
    || (a.key ?? '').localeCompare(b.key ?? ''))
}

export interface ResolvePendingInput {
  ids?: number[]
  blocker?: PendingBlocker
  key?: string
  action: PendingAction
  note?: string
  source?: EventSource
}

export interface ResolvePendingResult {
  changed: number
  ids: number[]
  /** Ids asked for that are not live pending applications, left untouched. */
  skipped: number[]
}

export const RESOLVE_PENDING_TARGET = 'resolve_pending needs either ids or a blocker, not both'
export const RESOLVE_PENDING_KEY_WITHOUT_BLOCKER = 'key names a group only together with blocker'
export const RESOLVE_PENDING_ANSWER_KEY = `blocker ${ANSWER_BLOCKER} needs the key of the question its group waits on`

function groupIds(db: Db, blocker: PendingBlocker, key: string | undefined): number[] {
  if (blocker === ANSWER_BLOCKER && key === undefined) throw new Error(RESOLVE_PENDING_ANSWER_KEY)
  const rows = db.prepare(`SELECT id FROM applications
      WHERE status = 'pending' AND deleted_at IS NULL AND pending_blocker = ? AND (? IS NULL OR pending_key = ?)
      ORDER BY id`).all(blocker, key ?? null, key ?? null) as { id: number }[]
  return rows.map((row) => row.id)
}

function resolveOne(db: Db, application: Application, action: PendingAction, note: string | undefined, source: EventSource) {
  const label = pendingBlockerLabel(application.pending_blocker ?? 'other')
  if (action === 'close') {
    return setStatus(db, application.id, 'deny_by_candidate', { source, note: note ?? `Closed from pending: ${label}` })
  }
  if (action === 'applied_myself') {
    return setStatus(db, application.id, 'applied', { source: 'user', note: note ?? `Applied by the user from pending: ${label}` })
  }
  return setStatus(db, application.id, 'pending', {
    source, pendingReason: application.pending_reason, pendingBlocker: READY_BLOCKER, note: note ?? `Ready from pending: ${label}`,
  })
}

/**
 * Clears pending applications in one step: the ids given, or every one in a blocker's group (one key, or all its keys
 * when none is named). Only live pending ones change, each with its own status event; nothing changes when the action
 * is not one a touched application's blocker allows.
 */
export function resolvePending(db: Db, input: ResolvePendingInput): ResolvePendingResult {
  if ((input.ids === undefined) === (input.blocker === undefined)) throw new Error(RESOLVE_PENDING_TARGET)
  if (input.key !== undefined && input.blocker === undefined) throw new Error(RESOLVE_PENDING_KEY_WITHOUT_BLOCKER)
  const source = input.source ?? 'agent'
  return transaction(db, () => {
    const requested = input.blocker === undefined ? [...new Set(input.ids)] : groupIds(db, input.blocker, input.key)
    const targets = requested.flatMap((id) => {
      const application = getApplication(db, id)
      return application?.status === 'pending' ? [application] : []
    })
    const refused = targets.filter((application) => !blockerAllows(application.pending_blocker ?? 'other', input.action))
    if (refused.length > 0) {
      const named = refused.map((application) => `${application.id} (${application.pending_blocker})`).join(', ')
      throw new Error(`action ${input.action} does not apply to pending applications ${named}; nothing was changed`)
    }
    for (const application of targets) resolveOne(db, application, input.action, input.note, source)
    const changed = new Set(targets.map((application) => application.id))
    return { changed: changed.size, ids: [...changed], skipped: requested.filter((id) => !changed.has(id)) }
  })
}
