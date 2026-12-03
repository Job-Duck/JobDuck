import { expect, test } from 'bun:test'
import {
  DEFAULT_PAGE_SIZE, DEFAULT_RECOMMENDATION_LIMIT, UNAVAILABLE_APPLY_MESSAGE, applyTarget, gateFor, popupsFor, recommend, searchPostings,
} from '../test-sites/engine/board'
import type { BoardSpec, Posting } from '../test-sites/engine/types'

function posting(id: string, overrides: Partial<Posting> = {}): Posting {
  return {
    id, title: 'Software Engineer', company: 'Acme', location: 'Berlin, Germany', remote: false, employmentType: 'full-time',
    level: 'mid', postedDaysAgo: 5, description: 'Build things.', tags: [], apply: { mode: 'flow', flowId: 'standard' },
    ...overrides,
  }
}

const postings = [
  posting('old-remote', { remote: true, postedDaysAgo: 20, tags: ['go'], salaryMin: 90000, salaryMax: 120000 }),
  posting('new-berlin', { postedDaysAgo: 1, title: 'Data Engineer', tags: ['python', 'sql'], level: 'senior' }),
  posting('mid-paris', { location: 'Paris, France', postedDaysAgo: 3, tags: ['typescript', 'react', 'sql'], salaryMin: 60000 }),
  posting('contract', { employmentType: 'contract', postedDaysAgo: 2, tags: ['typescript'] }),
]

const board = (overrides: Partial<BoardSpec> = {}): BoardSpec => ({
  layout: 'search', signIn: 'none', popups: [], filters: ['keyword', 'location', 'remote'], ...overrides,
})

const ids = (list: Posting[]) => list.map((item) => item.id)

test('search returns everything newest first when no filter is given', () => {
  expect(ids(searchPostings(board(), postings).results)).toEqual(['new-berlin', 'contract', 'mid-paris', 'old-remote'])
})

test('search applies the filters the board lists', () => {
  expect(ids(searchPostings(board(), postings, { keyword: 'data' }).results)).toEqual(['new-berlin'])
  expect(ids(searchPostings(board(), postings, { keyword: 'REACT' }).results)).toEqual(['mid-paris'])
  expect(ids(searchPostings(board(), postings, { location: 'paris' }).results)).toEqual(['mid-paris'])
  expect(ids(searchPostings(board(), postings, { remote: true }).results)).toEqual(['old-remote'])
})

test('search ignores filters the board does not list', () => {
  const query = { employmentType: 'contract', level: 'senior', postedWithinDays: 1, salaryMin: 100000 }
  expect(searchPostings(board(), postings, query).total).toBe(postings.length)
})

test('search honours every filter kind when the board lists it', () => {
  const all = board({
    filters: ['keyword', 'location', 'remote', 'employmentType', 'level', 'postedWithinDays', 'salaryMin'],
  })
  expect(ids(searchPostings(all, postings, { employmentType: 'Contract' }).results)).toEqual(['contract'])
  expect(ids(searchPostings(all, postings, { level: 'senior' }).results)).toEqual(['new-berlin'])
  expect(ids(searchPostings(all, postings, { postedWithinDays: 2 }).results)).toEqual(['new-berlin', 'contract'])
  expect(ids(searchPostings(all, postings, { salaryMin: 100000 }).results)).toEqual(['old-remote'])
  expect(ids(searchPostings(all, postings, { salaryMin: 50000 }).results)).toEqual(['mid-paris', 'old-remote'])
})

test('search pages by the board page size and clamps out-of-range pages', () => {
  const paged = board({ pageSize: 3 })
  const first = searchPostings(paged, postings)
  expect(first).toMatchObject({ total: 4, page: 1, pageCount: 2 })
  expect(first.results).toHaveLength(3)
  expect(ids(searchPostings(paged, postings, { page: 2 }).results)).toEqual(['old-remote'])
  expect(searchPostings(paged, postings, { page: 9 }).page).toBe(2)
  expect(searchPostings(paged, postings, { page: 0 }).page).toBe(1)
  expect(searchPostings(paged, [], {})).toMatchObject({ results: [], total: 0, page: 1, pageCount: 1 })
})

test('search falls back to the default page size', () => {
  const many = Array.from({ length: DEFAULT_PAGE_SIZE + 1 }, (_, index) => posting(`p${index}`))
  expect(searchPostings(board(), many).results).toHaveLength(DEFAULT_PAGE_SIZE)
})

test('recommend ranks the feed by skill overlap, then newest, and honours the limit', () => {
  const applicant = { skills: ['TypeScript', 'sql', 'react'] }
  expect(ids(recommend(postings, applicant))).toEqual(['mid-paris', 'new-berlin', 'contract', 'old-remote'])
  expect(ids(recommend(postings, applicant, 2))).toEqual(['mid-paris', 'new-berlin'])
  expect(recommend(postings, applicant, 0)).toEqual([])
  const many = Array.from({ length: DEFAULT_RECOMMENDATION_LIMIT + 1 }, (_, index) => posting(`p${index}`))
  expect(recommend(many, applicant)).toHaveLength(DEFAULT_RECOMMENDATION_LIMIT)
})

test('gateFor reports the sign-in wall for walled actions only when signed out', () => {
  expect(gateFor(board({ signIn: 'none' }), 'apply', false)).toBeNull()
  expect(gateFor(board({ signIn: 'to-apply' }), 'view', false)).toBeNull()
  expect(gateFor(board({ signIn: 'to-apply' }), 'apply', false)).toBe('sign-in')
  expect(gateFor(board({ signIn: 'to-view' }), 'search', false)).toBeNull()
  expect(gateFor(board({ signIn: 'to-view' }), 'view', false)).toBe('sign-in')
  expect(gateFor(board({ signIn: 'to-search' }), 'search', false)).toBe('sign-in')
  expect(gateFor(board({ signIn: 'to-search' }), 'search', true)).toBeNull()
})

test('popupsFor returns the popups for a trigger', () => {
  const popups = [
    { id: 'cookies', title: 'Cookies', body: 'We use cookies.', trigger: 'on-load', dismissLabel: 'Reject all' },
    { id: 'app', title: 'Get the app', body: 'Try our app.', trigger: 'on-scroll', dismissLabel: 'Not now' },
  ] as const
  const spec = board({ popups: [...popups] })
  expect(popupsFor(spec, 'on-load').map((popup) => popup.id)).toEqual(['cookies'])
  expect(popupsFor(spec, 'on-view')).toEqual([])
})

test('applyTarget returns the board flow, one-click flow, external ATS path or unavailable message', () => {
  expect(applyTarget(posting('a'))).toEqual({ mode: 'flow', flowId: 'standard' })
  expect(applyTarget(posting('b', { apply: { mode: 'one-click', flowId: 'quick' } }))).toEqual({ mode: 'one-click', flowId: 'quick' })
  expect(applyTarget(posting('c', { apply: { mode: 'external', siteId: 'acme-ats' } })))
    .toEqual({ mode: 'external', siteId: 'acme-ats', path: '/acme-ats/jobs/c' })
  expect(applyTarget(posting('d', { apply: { mode: 'unavailable' } })))
    .toEqual({ mode: 'unavailable', message: UNAVAILABLE_APPLY_MESSAGE })
})
