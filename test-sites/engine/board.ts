import type { Applicant, BoardFilter, BoardSpec, PopupSpec, PopupTrigger, Posting, SignInWall } from './types'

export const DEFAULT_PAGE_SIZE = 10
export const DEFAULT_RECOMMENDATION_LIMIT = 20

export interface BoardQuery {
  keyword?: string
  location?: string
  remote?: boolean
  employmentType?: string
  level?: string
  postedWithinDays?: number
  salaryMin?: number
  page?: number
}

export interface SearchPage {
  results: Posting[]
  total: number
  page: number
  pageCount: number
}

export type BoardAction = 'search' | 'view' | 'apply'

export type ResolvedApplyTarget =
  | { mode: 'flow'; flowId: string }
  | { mode: 'one-click'; flowId: string }
  | { mode: 'external'; siteId: string; path: string }
  | { mode: 'unavailable'; message: string }

export const UNAVAILABLE_APPLY_MESSAGE =
  'We cannot put you forward for this role. The employer is not taking applications through us for it.'

const contains = (text: string, needle: string) => text.toLowerCase().includes(needle.trim().toLowerCase())

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

const searchableText = (posting: Posting) =>
  [posting.title, posting.company, posting.description, ...posting.tags].join(' ')

const FILTER_MATCHERS: { [K in BoardFilter]: (posting: Posting, value: NonNullable<BoardQuery[K]>) => boolean } = {
  keyword: (posting, keyword) => contains(searchableText(posting), keyword),
  location: (posting, location) => contains(posting.location, location),
  remote: (posting, remote) => posting.remote === remote,
  employmentType: (posting, type) => sameText(posting.employmentType, type),
  level: (posting, level) => sameText(posting.level, level),
  postedWithinDays: (posting, days) => posting.postedDaysAgo <= days,
  salaryMin: (posting, salary) => (posting.salaryMax ?? posting.salaryMin ?? -1) >= salary,
}

function matchesFilter<K extends BoardFilter>(posting: Posting, filter: K, query: BoardQuery): boolean {
  const value = query[filter]
  if (value === undefined || value === '') return true
  return FILTER_MATCHERS[filter](posting, value as NonNullable<BoardQuery[K]>)
}

const newestFirst = (a: Posting, b: Posting) => a.postedDaysAgo - b.postedDaysAgo || a.id.localeCompare(b.id)

export function searchPostings(board: BoardSpec, postings: Posting[], query: BoardQuery = {}): SearchPage {
  const pageSize = board.pageSize ?? DEFAULT_PAGE_SIZE
  const matches = postings
    .filter((posting) => board.filters.every((filter) => matchesFilter(posting, filter, query)))
    .sort(newestFirst)
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize))
  const page = Math.min(Math.max(1, Math.floor(query.page ?? 1)), pageCount)
  const start = (page - 1) * pageSize
  return { results: matches.slice(start, start + pageSize), total: matches.length, page, pageCount }
}

function skillOverlap(posting: Posting, skills: Set<string>): number {
  return posting.tags.filter((tag) => skills.has(tag.trim().toLowerCase())).length
}

export function recommend(
  postings: Posting[], applicant: Pick<Applicant, 'skills'>, limit = DEFAULT_RECOMMENDATION_LIMIT,
): Posting[] {
  const skills = new Set(applicant.skills.map((skill) => skill.trim().toLowerCase()))
  return postings
    .map((posting) => ({ posting, score: skillOverlap(posting, skills) }))
    .sort((a, b) => b.score - a.score || newestFirst(a.posting, b.posting))
    .slice(0, Math.max(0, limit))
    .map(({ posting }) => posting)
}

const WALLED_ACTIONS: Record<SignInWall, BoardAction[]> = {
  'none': [],
  'to-search': ['search', 'view', 'apply'],
  'to-view': ['view', 'apply'],
  'to-apply': ['apply'],
}

export function gateFor(board: BoardSpec, action: BoardAction, signedIn: boolean): 'sign-in' | null {
  if (signedIn) return null
  return WALLED_ACTIONS[board.signIn].includes(action) ? 'sign-in' : null
}

export function popupsFor(board: BoardSpec, trigger: PopupTrigger): PopupSpec[] {
  return board.popups.filter((popup) => popup.trigger === trigger)
}

export const externalApplyPath = (siteId: string, postingId: string) => `/${siteId}/jobs/${postingId}`

export function applyTarget(posting: Posting): ResolvedApplyTarget {
  const { apply } = posting
  if (apply.mode === 'external') return { mode: 'external', siteId: apply.siteId, path: externalApplyPath(apply.siteId, posting.id) }
  if (apply.mode === 'unavailable') return { mode: 'unavailable', message: UNAVAILABLE_APPLY_MESSAGE }
  return apply
}
