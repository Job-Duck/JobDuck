import { z } from 'zod'
import { formatIssues } from './applications'
import { type Db, nowIso, one, transaction } from './client'
import {
  FACT_CONTENT_COLUMNS, type FactInput, type ProfileFact, nextFactSortOrder, parseTags, saveFacts, validateFact,
} from './profile-facts'

export const DRAFT_SET_STATUSES = ['open', 'saved', 'discarded'] as const
export const DRAFT_SET_SOURCES = ['dashboard', 'agent'] as const
export const FILL_GAPS = 'fill_gaps'
export const MAX_DRAFTS_PER_SET = 100
export const DRAFT_TARGET = /^(fill_gaps|expand:[1-9]\d*)$/
export const DRAFT_TARGET_MESSAGE = `target must be ${FILL_GAPS} or expand:N with N from 1 to ${MAX_DRAFTS_PER_SET}`
const MAX_NAME_LENGTH = 200
export const MAX_NOTE_LENGTH = 2000

export type DraftSetStatus = (typeof DRAFT_SET_STATUSES)[number]
export type DraftSetSource = (typeof DRAFT_SET_SOURCES)[number]
/** Set on the tool server a dashboard run starts, so the draft sets it opens are marked as the dashboard's. */
export const RUN_SOURCE_ENV = 'JOBDUCK_RUN_SOURCE'
export const DASHBOARD_RUN_SOURCE: DraftSetSource = 'dashboard'

export const runSourceFromEnv = (env: NodeJS.ProcessEnv): DraftSetSource =>
  env[RUN_SOURCE_ENV] === DASHBOARD_RUN_SOURCE ? DASHBOARD_RUN_SOURCE : 'agent'

type ContentColumn = (typeof FACT_CONTENT_COLUMNS)[number]

export type DraftContent = Pick<FactInput, ContentColumn>
export type DraftInput = DraftContent & { selected?: boolean }
export type DraftPatch = Partial<DraftInput>
export type SaveMode = 'append' | 'replace'

export interface FactDraft extends Pick<ProfileFact, ContentColumn> {
  id: number
  set_id: number
  sort_order: number
  selected: boolean
}

export interface FactDraftSet {
  id: number
  company: string
  title: string
  experience_index: number | null
  target: string
  note: string | null
  status: DraftSetStatus
  source: DraftSetSource
  created_at: string
  closed_at: string | null
  drafts: FactDraft[]
}

export interface CommitResult {
  set: FactDraftSet
  facts: ProfileFact[]
}

export class DraftNotFound extends Error {}

export class DraftSetClosed extends Error {
  constructor(readonly setId: number, readonly status: DraftSetStatus) {
    super(`draft set ${setId} is ${status}; a closed set never changes, so start a new one`)
  }
}

const expandCount = (target: string) => Number(target.slice('expand:'.length))

export const DraftTarget = z.string().regex(DRAFT_TARGET, DRAFT_TARGET_MESSAGE)
  .refine((target) => target === FILL_GAPS || expandCount(target) <= MAX_DRAFTS_PER_SET, DRAFT_TARGET_MESSAGE)

export const DraftRole = z.object({
  company: z.string().trim().min(1, 'is required').max(MAX_NAME_LENGTH),
  title: z.string().trim().min(1, 'is required').max(MAX_NAME_LENGTH),
  experience_index: z.number().int().min(0).nullish(),
})

const OpenSetSchema = z.object({
  role: DraftRole,
  target: DraftTarget.optional(),
  note: z.string().trim().max(MAX_NOTE_LENGTH).nullish(),
  source: z.enum(DRAFT_SET_SOURCES),
})

export type OpenDraftSetInput = z.input<typeof OpenSetSchema>

type SetRow = Omit<FactDraftSet, 'drafts'>

interface DraftRow extends Omit<FactDraft, 'skills' | 'tools' | 'selected'> {
  skills: string | null
  tools: string | null
  selected: number
}

const toDraft = (row: DraftRow): FactDraft => ({ ...row, selected: row.selected === 1, skills: parseTags(row.skills), tools: parseTags(row.tools) })

const draftsOf = (db: Db, setId: number) =>
  (db.prepare('SELECT * FROM fact_drafts WHERE set_id = ? ORDER BY sort_order, id').all(setId) as DraftRow[]).map(toDraft)

const findSet = (db: Db, id: number) => one<SetRow>(db.prepare('SELECT * FROM fact_draft_sets WHERE id = ?'), id)
const findDraft = (db: Db, id: number) => one<DraftRow>(db.prepare('SELECT * FROM fact_drafts WHERE id = ?'), id)

function requireSet(db: Db, id: number): SetRow {
  const set = findSet(db, id)
  if (!set) throw new DraftNotFound(`draft set ${id} not found`)
  return set
}

function requireOpen(db: Db, id: number): SetRow {
  const set = requireSet(db, id)
  if (set.status !== 'open') throw new DraftSetClosed(id, set.status)
  return set
}

function requireDraft(db: Db, id: number): DraftRow {
  const draft = findDraft(db, id)
  if (!draft) throw new DraftNotFound(`draft ${id} not found`)
  return draft
}

const withDrafts = (db: Db, set: SetRow): FactDraftSet => ({ ...set, drafts: draftsOf(db, set.id) })

/** Validates a draft as the fact it would become under the set's role, so a draft that saves can always be committed. */
function validDraft(set: SetRow, draft: DraftContent, label: string) {
  const fact = validateFact({ ...draft, company: set.company, role: set.title }, label)
  return FACT_CONTENT_COLUMNS.map((column) =>
    (column === 'skills' || column === 'tools' ? JSON.stringify(fact[column]) : fact[column]))
}

export function getDraftSet(db: Db, id: number): FactDraftSet | undefined {
  const set = findSet(db, id)
  return set ? withDrafts(db, set) : undefined
}

export function listDraftSets(db: Db, filter: { status?: DraftSetStatus } = {}): FactDraftSet[] {
  const rows = filter.status === undefined
    ? db.prepare('SELECT * FROM fact_draft_sets ORDER BY created_at DESC, id DESC').all() as SetRow[]
    : db.prepare('SELECT * FROM fact_draft_sets WHERE status = ? ORDER BY created_at DESC, id DESC').all(filter.status) as SetRow[]
  return rows.map((row) => withDrafts(db, row))
}

export function openDraftSet(db: Db, input: OpenDraftSetInput): FactDraftSet {
  const parsed = OpenSetSchema.safeParse(input)
  if (!parsed.success) throw new Error(formatIssues(parsed.error))
  const { role, target, note, source } = parsed.data
  const row = one<{ id: number }>(db.prepare(`INSERT INTO fact_draft_sets
      (company, title, experience_index, target, note, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`),
  role.company, role.title, role.experience_index ?? null, target ?? FILL_GAPS, note ? note : null, source, nowIso())
  if (!row) throw new Error('openDraftSet returned no row')
  return getDraftSet(db, row.id)!
}

/** Writes drafts into an open set in the given order: append adds them after its drafts, replace swaps them all. */
export function saveDrafts(db: Db, setId: number, drafts: DraftInput[], options: { mode?: SaveMode } = {}): FactDraftSet {
  const mode = options.mode ?? 'append'
  return transaction(db, () => {
    const set = requireOpen(db, setId)
    const rows = drafts.map((draft, index) => validDraft(set, draft, `drafts[${index}]`))
    if (mode === 'replace') db.prepare('DELETE FROM fact_drafts WHERE set_id = ?').run(setId)
    const kept = draftsOf(db, setId)
    if (kept.length + rows.length > MAX_DRAFTS_PER_SET) {
      throw new Error(`a draft set holds at most ${MAX_DRAFTS_PER_SET} drafts; set ${setId} would hold ${kept.length + rows.length}`)
    }
    const start = kept.reduce((max, draft) => Math.max(max, draft.sort_order + 1), 0)
    const insert = db.prepare(`INSERT INTO fact_drafts (set_id, sort_order, selected, ${FACT_CONTENT_COLUMNS.join(', ')})
        VALUES (?, ?, ?, ${FACT_CONTENT_COLUMNS.map(() => '?').join(', ')})`)
    rows.forEach((values, index) => insert.run(setId, start + index, drafts[index]!.selected === false ? 0 : 1, ...values))
    return withDrafts(db, set)
  })
}

export function updateDraft(db: Db, id: number, patch: DraftPatch): FactDraft {
  return transaction(db, () => {
    const current = toDraft(requireDraft(db, id))
    const set = requireOpen(db, current.set_id)
    const { selected, ...fields } = patch
    const changes = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
    const merged = { ...Object.fromEntries(FACT_CONTENT_COLUMNS.map((column) => [column, current[column]])), ...changes } as DraftContent
    const values = validDraft(set, merged, `draft ${id}`)
    db.prepare(`UPDATE fact_drafts SET ${FACT_CONTENT_COLUMNS.map((column) => `${column} = ?`).join(', ')}, selected = ?
        WHERE id = ?`).run(...values, (selected ?? current.selected) ? 1 : 0, id)
    return toDraft(requireDraft(db, id))
  })
}

/** Puts the set's drafts in the order of `ids`, which must name each of its drafts exactly once. */
export function reorderDrafts(db: Db, setId: number, ids: number[]): FactDraftSet {
  return transaction(db, () => {
    const set = requireOpen(db, setId)
    const current = draftsOf(db, setId).map((draft) => draft.id)
    const same = ids.length === current.length && new Set(ids).size === ids.length && ids.every((id) => current.includes(id))
    if (!same) throw new Error(`ids must list each draft of set ${setId} exactly once: ${current.join(', ') || 'none'}`)
    const move = db.prepare('UPDATE fact_drafts SET sort_order = ? WHERE id = ?')
    ids.forEach((id, index) => move.run(index, id))
    return withDrafts(db, set)
  })
}

export function deleteDraft(db: Db, id: number): FactDraft {
  return transaction(db, () => {
    const draft = toDraft(requireDraft(db, id))
    requireOpen(db, draft.set_id)
    db.prepare('DELETE FROM fact_drafts WHERE id = ?').run(id)
    return draft
  })
}

const close = (db: Db, setId: number, status: Exclude<DraftSetStatus, 'open'>) =>
  db.prepare('UPDATE fact_draft_sets SET status = ?, closed_at = ? WHERE id = ?').run(status, nowIso(), setId)

/** Saves the selected drafts as accepted facts in draft order, after the role's facts, and closes the set, all or nothing. */
export function commitDraftSet(db: Db, setId: number): CommitResult {
  return transaction(db, () => {
    const set = requireOpen(db, setId)
    const selected = draftsOf(db, setId).filter((draft) => draft.selected)
    if (selected.length === 0) throw new Error(`draft set ${setId} has no selected draft; select one or discard the set`)
    const start = nextFactSortOrder(db, set.company, set.title)
    const facts = selected.map((draft, index): FactInput => ({
      ...Object.fromEntries(FACT_CONTENT_COLUMNS.map((column) => [column, draft[column]])) as DraftContent,
      company: set.company,
      role: set.title,
      sort_order: start + index,
    }))
    const saved = saveFacts(db, facts, { status: 'accepted' })
    close(db, setId, 'saved')
    return { set: withDrafts(db, requireSet(db, setId)), facts: saved.facts }
  })
}

export function discardDraftSet(db: Db, setId: number): FactDraftSet {
  return transaction(db, () => {
    requireOpen(db, setId)
    close(db, setId, 'discarded')
    return withDrafts(db, requireSet(db, setId))
  })
}
