import {
  ANSWER_BLOCKER, APPLY_ANSWERS_PREFIX, PENDING_BLOCKERS, type PendingAction, type PendingBlocker, pendingBlockerLabel,
} from '../../../src/engine/applications/pending-reasons'
import { PROFILE_FIELDS } from '../../../src/engine/profile/profile-fields'
import { type Draft, type Field, fieldOf, withField } from './forms'
import { getPath } from './paths'
import type { ApplicationRow, PendingGroup } from './types'

export const PENDING_GROUPS_PATH = '/api/applications/pending'
export const RESOLVE_PENDING_PATH = '/api/applications/pending/resolve'

export const WAITING_TITLE = 'Waiting On You'
export const ANSWERED_NOTE = 'Answered: The Agent Resumes These Next Run'
export const ANSWER_ONCE = 'Answer Once'
export const ALL_BLOCKERS = ''

export const PENDING_ACTION_LABELS: Readonly<Record<PendingAction, string>> = {
  close: 'Close All',
  ready: 'Mark Ready',
  applied_myself: 'I Applied Myself',
}

/** Actions that cannot be undone from the group, so the dashboard asks first. */
export const CONFIRMED_ACTIONS: readonly PendingAction[] = ['close', 'applied_myself']

export const COMPANIES_PREVIEW = 3

export const applicationCount = (count: number) => `${count} ${count === 1 ? 'Application' : 'Applications'}`

export const pendingGroupId = (group: Pick<PendingGroup, 'blocker' | 'key'>) => `${group.blocker}:${group.key ?? ''}`

const answerSlug = (key: string) => (key.startsWith(APPLY_ANSWERS_PREFIX) ? key.slice(APPLY_ANSWERS_PREFIX.length) : key)

const fieldSpec = (key: string) => PROFILE_FIELDS.find((field) => field.key === key)

/** The question an answer group waits on: its field's label where the profile schema has one, else the key itself. */
export const answerKeyLabel = (key: string): string => fieldSpec(key)?.label ?? answerSlug(key)

export interface CompanyLine {
  id: number
  line: string
}

/** The first companies of a group, each with its application id, and how many more the group holds. */
export function companiesPreview(group: Pick<PendingGroup, 'ids' | 'companies' | 'count'>, limit = COMPANIES_PREVIEW) {
  const shown: CompanyLine[] = group.companies.slice(0, limit).map((line, index) => ({ id: group.ids[index]!, line }))
  return { shown, more: Math.max(group.count - shown.length, 0) }
}

export interface ConfirmCopy {
  title: string
  body: string
  confirm: string
}

export function confirmCopy(action: PendingAction, count: number): ConfirmCopy {
  const subject = applicationCount(count)
  if (action === 'close') {
    return {
      title: `Close ${subject}?`,
      body: `Each one moves to Closed as declined by you, and the agent stops working on it. This cannot be undone here: only applying again reopens one.`,
      confirm: `Close ${subject}`,
    }
  }
  if (action === 'applied_myself') {
    return {
      title: `Mark ${subject} As Applied?`,
      body: 'Each one moves to Applied, recorded as applied by you today, and the agent never applies to it.',
      confirm: `Mark ${subject} As Applied`,
    }
  }
  return {
    title: `Mark ${subject} Ready?`,
    body: 'They stay pending and the agent resumes them on its next run.',
    confirm: `Mark ${subject} Ready`,
  }
}

const RESOLVED_VERBS: Readonly<Record<PendingAction, string>> = {
  close: 'Closed',
  ready: 'Marked Ready',
  applied_myself: 'Marked Applied',
}

export const resolvedMessage = (action: PendingAction, changed: number) => `${RESOLVED_VERBS[action]}: ${applicationCount(changed)}`

export const groupNeedsAnswer = (group: Pick<PendingGroup, 'blocker' | 'key' | 'answered'>) =>
  group.blocker === ANSWER_BLOCKER && group.key !== null && group.answered === false

export interface BlockerCount {
  blocker: PendingBlocker
  label: string
  count: number
}

const blockerOrder = Object.keys(PENDING_BLOCKERS) as PendingBlocker[]

/** The blockers the pending rows carry, in the engine's order, each with its count. */
export function blockerCounts(rows: readonly Pick<ApplicationRow, 'status' | 'pending_blocker'>[]): BlockerCount[] {
  const counts = new Map<PendingBlocker, number>()
  for (const row of rows) {
    if (row.status === 'pending' && row.pending_blocker) counts.set(row.pending_blocker, (counts.get(row.pending_blocker) ?? 0) + 1)
  }
  return blockerOrder.filter((blocker) => counts.has(blocker))
    .map((blocker) => ({ blocker, label: pendingBlockerLabel(blocker), count: counts.get(blocker)! }))
}

export const matchesBlocker = (row: Pick<ApplicationRow, 'status' | 'pending_blocker'>, blocker: string) =>
  blocker === ALL_BLOCKERS || (row.status === 'pending' && row.pending_blocker === blocker)

export const rowBlockerLabel = (row: Pick<ApplicationRow, 'status' | 'pending_blocker'>): string | null =>
  row.status === 'pending' && row.pending_blocker ? pendingBlockerLabel(row.pending_blocker) : null

/** Where an answer key is written: a schema field in its own store, else an `[apply.answers]` entry. */
export interface AnswerTarget {
  store: 'profile' | 'permissions'
  field: Field
  read: (doc: Draft) => unknown
  write: (doc: Draft, value: unknown) => Draft
}

const ANSWERS_PATH = APPLY_ANSWERS_PREFIX.slice(0, -1)

export function answerTarget(key: string): AnswerTarget {
  const spec = fieldSpec(key)
  if (spec) {
    const field = fieldOf(spec)
    return {
      store: spec.store === 'permissions' ? 'permissions' : 'profile',
      field,
      read: (doc) => getPath(doc, key),
      write: (doc, value) => withField(doc, field, value),
    }
  }
  const slug = answerSlug(key)
  const answersOf = (doc: Draft) => {
    const answers = getPath(doc, ANSWERS_PATH)
    return answers !== null && typeof answers === 'object' ? (answers as Record<string, unknown>) : {}
  }
  return {
    store: 'permissions',
    field: { key: `${APPLY_ANSWERS_PREFIX}${slug}`, label: slug, type: 'textarea', wide: true },
    read: (doc) => answersOf(doc)[slug],
    write: (doc, value) => {
      const apply = getPath(doc, 'apply')
      const applyTable = apply !== null && typeof apply === 'object' ? (apply as Draft) : {}
      return { ...doc, apply: { ...applyTable, answers: { ...answersOf(doc), [slug]: value } } }
    },
  }
}
