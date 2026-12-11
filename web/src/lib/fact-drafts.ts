import type { ProfileFact } from './types'

export const FACT_DRAFTS_PATH = '/api/fact-drafts'
export const FILL_GAPS = 'fill_gaps'
export const EXPAND_STEP = 5
export const EXPAND_CAP = 10
export const MAX_DRAFTS_PER_SET = 100
export const MAX_NOTE_CHARS = 2000

export type DraftSetStatus = 'open' | 'saved' | 'discarded'

export type DraftSetSource = 'dashboard' | 'agent'

export const SOURCE_LABELS: Record<DraftSetSource, string> = { dashboard: 'From The Dashboard', agent: 'From Your Agent' }

export type DraftContent = Pick<ProfileFact, 'project' | 'category' | 'action' | 'outcome' | 'metrics' | 'skills' | 'tools' | 'basis'
  | 'confidence' | 'rationale'>

export interface FactDraft extends DraftContent {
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

export interface ExperienceRole {
  index: number
  company: string
  title: string
}

export const draftSetPath = (id: number) => `${FACT_DRAFTS_PATH}/${id}`
export const draftPath = (id: number) => `${FACT_DRAFTS_PATH}/drafts/${id}`
export const openDraftSetsPath = `${FACT_DRAFTS_PATH}?status=open`

export const expandTarget = (count: number) => `expand:${count}`

/** Bullets an Expand run aims for: five more than the role has, capped at ten. */
export function defaultExpandCount(current: number): number {
  return Math.min(EXPAND_CAP, current + EXPAND_STEP)
}

export function targetLabel(target: string): string {
  if (target === FILL_GAPS) return 'Fill Gaps'
  const count = Number(target.replace(/^expand:/, ''))
  return Number.isInteger(count) && count > 0 ? `Expand To ${count} ${count === 1 ? 'Bullet' : 'Bullets'}` : target
}

export const STATUS_LABELS: Record<DraftSetStatus, string> = { open: 'Open', saved: 'Saved As Facts', discarded: 'Discarded' }

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()

export const isRoleFact = (fact: Pick<ProfileFact, 'company' | 'role'>, role: Pick<ExperienceRole, 'company' | 'title'>) =>
  same(fact.company, role.company) && same(fact.role, role.title)

/** The profile's experience entries that name both a title and a company, the ones a draft set can be opened for. */
export function experienceRoles(experience: unknown): ExperienceRole[] {
  if (!Array.isArray(experience)) return []
  return experience.flatMap((entry: unknown, index) => {
    if (typeof entry !== 'object' || entry === null) return []
    const { company, title } = entry as { company?: unknown; title?: unknown }
    if (typeof company !== 'string' || typeof title !== 'string' || company.trim() === '' || title.trim() === '') return []
    return [{ index, company: company.trim(), title: title.trim() }]
  })
}

export function draftSetIdFromQuery(query: string | undefined): number | null {
  const value = new URLSearchParams(query ?? '').get('drafts')
  if (value === null || !/^[1-9]\d*$/.test(value)) return null
  return Number(value)
}

export const selectedCount = (set: Pick<FactDraftSet, 'drafts'>) => set.drafts.filter((draft) => draft.selected).length

const MINUTE_MS = 60_000
const HOUR_MINUTES = 60
const DAY_HOURS = 24

export function ageText(iso: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - new Date(iso).getTime()) / MINUTE_MS))
  if (minutes < 1) return 'just now'
  if (minutes < HOUR_MINUTES) return `${minutes} min ago`
  const hours = Math.floor(minutes / HOUR_MINUTES)
  if (hours < DAY_HOURS) return `${hours} h ago`
  const days = Math.floor(hours / DAY_HOURS)
  return `${days} ${days === 1 ? 'day' : 'days'} ago`
}
