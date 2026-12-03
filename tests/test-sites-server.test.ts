import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { DEFAULT_TEST_SITES_PORT } from '../scripts/lib/dev-ports'
import {
  HTTP_BAD_REQUEST, HTTP_CONFLICT, HTTP_FORBIDDEN, HTTP_GONE, HTTP_NOT_FOUND, HTTP_OK, HTTP_SERVICE_UNAVAILABLE, HTTP_UNAUTHORIZED,
} from '../src/engine/common/http-status'
import { MS_PER_MINUTE } from '../src/engine/common/time'
import { UNAVAILABLE_APPLY_MESSAGE } from '../test-sites/engine/board'
import { hashPassword } from '../test-sites/engine/flow'
import { type SubmissionStore, createMemoryStore } from '../test-sites/engine/store'
import type { Applicant, FlowSpec, Posting, SiteConfig } from '../test-sites/engine/types'
import { CLIENT_NOT_BUILT_MESSAGE, type TestSitesServer, createTestSitesServer } from '../test-sites/server'

const T0 = Date.UTC(2026, 11, 2)
const PASSWORD = 'correct-horse'
const TIMEOUT_MINUTES = 30

const applicant: Applicant = {
  firstName: 'Ada', lastName: 'Example', email: 'ada@example.test', phone: '+1 555 0100', city: 'Springfield',
  country: 'Exampleland', linkedinUrl: 'https://linkedin.example.test/ada', portfolioUrl: 'https://ada.example.test',
  headline: 'Engineer', yearsExperience: 5, workAuthorization: 'yes', resumeFileName: 'ada.pdf', skills: ['typescript', 'sql'],
}

const resumeParse = { firstName: 'Parsed', email: 'parsed@example.test' }

const atsFlow: FlowSpec = {
  id: 'ats-standard',
  sessionTimeoutMinutes: TIMEOUT_MINUTES,
  steps: [
    {
      id: 'resume', title: 'Resume', kind: 'form', parsesResume: true,
      fields: [{ id: 'cv', label: 'Resume', kind: 'file', required: true, accept: ['.pdf'] }],
    },
    {
      id: 'contact', title: 'Contact', kind: 'form',
      fields: [
        { id: 'first', label: 'First name', kind: 'text', required: true, prefill: 'firstName' },
        { id: 'email', label: 'Email', kind: 'email', required: true, prefill: 'email' },
        { id: 'relocate', label: 'Relocate', kind: 'checkbox' },
      ],
    },
    { id: 'robot', title: 'Are you human?', kind: 'gate', gate: 'human-check' },
    { id: 'verify', title: 'Verify email', kind: 'gate', gate: 'email-code' },
    { id: 'review', title: 'Review', kind: 'review', confirm: 'Submit' },
  ],
}

const quickFlow: FlowSpec = {
  id: 'quick',
  steps: [
    { id: 'contact', title: 'Contact', kind: 'form', fields: [{ id: 'first', label: 'First name', kind: 'text', required: true, prefill: 'firstName' }] },
    { id: 'review', title: 'Review', kind: 'review' },
  ],
}

const posting = (id: string, overrides: Partial<Posting>): Posting => ({
  id, title: `Role ${id}`, company: 'Acme', location: 'Remote', remote: true, employmentType: 'Full-time', level: 'Senior',
  postedDaysAgo: 1, description: 'Build things', tags: ['typescript'], apply: { mode: 'flow', flowId: quickFlow.id }, ...overrides,
})

const postings: Posting[] = [
  posting('p-ats', { apply: { mode: 'flow', flowId: atsFlow.id } }),
  posting('p-ext', { title: 'External role', apply: { mode: 'external', siteId: 'atlas' } }),
  posting('p-board', { title: 'Board role', tags: ['sql'], salaryMin: 100000, salaryMax: 120000 }),
  posting('p-feed', { title: 'Feed role', tags: ['typescript', 'sql'] }),
  posting('p-gone', { title: 'Unavailable role', apply: { mode: 'unavailable' } }),
]

const sites: SiteConfig[] = [
  {
    id: 'atlas', name: 'Atlas Careers', kind: 'ats', tagline: 'Careers', mimics: 'a hosted ATS',
    flows: [atsFlow, quickFlow], postings: ['p-ats'], employers: [{ id: 'acme', name: 'Acme' }],
  },
  {
    id: 'walled', name: 'Walled Jobs', kind: 'board', tagline: 'Sign in first', mimics: 'a walled board',
    board: { layout: 'search', signIn: 'to-search', popups: [], filters: ['keyword', 'remote', 'salaryMin'] },
    flows: [quickFlow], postings: ['p-board'],
  },
  {
    id: 'open', name: 'Open Board', kind: 'board', tagline: 'Browse freely', mimics: 'an open board',
    board: {
      layout: 'search', signIn: 'to-apply', filters: ['keyword'],
      popups: [
        { id: 'cookies', title: 'Cookies', body: 'We use cookies', trigger: 'on-load', dismissLabel: 'OK' },
        { id: 'alert', title: 'Job alert', body: 'Get alerts', trigger: 'on-view', dismissLabel: 'No thanks' },
      ],
    },
    flows: [quickFlow], postings: ['p-board', 'p-ext', 'p-gone'],
  },
  {
    id: 'feed', name: 'Feed Board', kind: 'board', tagline: 'For you', mimics: 'a feed board',
    board: { layout: 'feed', signIn: 'to-view', popups: [], filters: [] },
    flows: [quickFlow], postings: ['p-feed', 'p-board'],
  },
]

function flowForPosting(site: SiteConfig, { apply }: Posting): FlowSpec | undefined {
  if (apply.mode === 'unavailable') return undefined
  return apply.mode === 'external' ? site.flows[0] : site.flows.find((flow) => flow.id === apply.flowId)
}

let clock = T0
let store: SubmissionStore
let publicDir: string
let server: TestSitesServer

beforeEach(() => {
  clock = T0
  store = createMemoryStore()
  publicDir = mkdtempSync(join(tmpdir(), 'test-sites-public-'))
  server = createTestSitesServer({
    sites, postings, flowForPosting, applicant, resumeParse, store, publicDir, port: 0, now: () => clock,
    accounts: [
      { siteId: 'walled', email: applicant.email, passwordHash: hashPassword(PASSWORD) },
      { siteId: 'open', email: applicant.email, passwordHash: hashPassword(PASSWORD) },
      { siteId: 'feed', email: applicant.email, passwordHash: hashPassword(PASSWORD) },
    ],
  })
})

afterEach(async () => {
  await server.close()
  rmSync(publicDir, { recursive: true, force: true })
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; body: Json; headers: Headers }> {
  const response = await fetch(`${server.url}${path}`, init)
  const text = await response.text()
  let body: Json = text
  try {
    body = JSON.parse(text)
  } catch {
    // plain-text responses stay as text
  }
  return { status: response.status, body, headers: response.headers }
}

const post = (path: string, body: unknown, cookie?: string) => call(path, {
  method: 'POST', body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
})

const get = (path: string, cookie?: string) => call(path, cookie ? { headers: { Cookie: cookie } } : {})

async function signIn(siteId: string): Promise<string> {
  const { status, headers } = await post(`/${siteId}/api/sign-in`, { email: applicant.email, password: PASSWORD })
  expect(status).toBe(HTTP_OK)
  return headers.get('set-cookie')!.split(';')[0]!
}

const stepPath = (siteId: string, id: string, stepId: string) =>
  `/${siteId}/api/applications/${encodeURIComponent(id)}/steps/${stepId}`

test('binds 127.0.0.1 on the requested port and defaults to the dev-ports value', () => {
  expect(server.url).toBe(`http://127.0.0.1:${server.port}`)
  expect(server.port).toBeGreaterThan(0)
  expect(DEFAULT_TEST_SITES_PORT).toBeGreaterThan(0)
})

test('GET /api/sites lists every site as a summary', async () => {
  const { status, body } = await get('/api/sites')
  expect(status).toBe(HTTP_OK)
  expect(body.sites).toEqual(sites.map(({ id, name, kind, tagline, mimics }) => ({ id, name, kind, tagline, mimics })))
})

test('an unknown site answers 404', async () => {
  const { status, body } = await get('/nowhere/api/site')
  expect(status).toBe(HTTP_NOT_FOUND)
  expect(body.error).toContain('nowhere')
})

test('sign-in sets a per-site HttpOnly SameSite=Lax cookie and lifts the search wall', async () => {
  const walled = await get('/walled/api/postings')
  expect(walled.status).toBe(HTTP_UNAUTHORIZED)
  expect(walled.body.gate).toBe('sign-in')

  const wrong = await post('/walled/api/sign-in', { email: applicant.email, password: 'nope-nope' })
  expect(wrong.status).toBe(HTTP_UNAUTHORIZED)
  expect(wrong.headers.get('set-cookie')).toBeNull()

  const { headers } = await post('/walled/api/sign-in', { email: applicant.email, password: PASSWORD })
  const setCookie = headers.get('set-cookie')!
  expect(setCookie).toContain('Path=/walled')
  expect(setCookie).toContain('HttpOnly')
  expect(setCookie).toContain('SameSite=Lax')
  const cookie = setCookie.split(';')[0]!

  const site = await get('/walled/api/site', cookie)
  expect(site.body).toMatchObject({ id: 'walled', signedIn: true, email: applicant.email, board: sites[1]!.board })
  expect((await get('/open/api/site', cookie)).body).toMatchObject({ id: 'open', signedIn: false })

  const search = await get('/walled/api/postings?keyword=board&remote=true&salaryMin=110000', cookie)
  expect(search.status).toBe(HTTP_OK)
  expect(search.body).toMatchObject({ total: 1, page: 1, pageCount: 1 })
  expect(search.body.results.map((result: Posting) => result.id)).toEqual(['p-board'])

  const out = await call('/walled/api/sign-out', { method: 'POST', headers: { Cookie: cookie } })
  expect(out.headers.get('set-cookie')).toContain('Max-Age=0')
  expect((await get('/walled/api/postings', cookie)).status).toBe(HTTP_UNAUTHORIZED)
})

test('a malformed search filter answers 400 with what failed', async () => {
  const cookie = await signIn('walled')
  const { status, body } = await get('/walled/api/postings?salaryMin=lots', cookie)
  expect(status).toBe(HTTP_BAD_REQUEST)
  expect(body.error).toBe("salaryMin must be a number, got 'lots'")
})

test('recommendations serve feed boards only and honour the view wall', async () => {
  const feed = await get('/feed/api/recommendations')
  expect(feed.status).toBe(HTTP_OK)
  expect(feed.body.results.map((result: Posting) => result.id)).toEqual(['p-feed', 'p-board'])
  expect((await get('/open/api/recommendations')).status).toBe(HTTP_NOT_FOUND)

  const blocked = await get('/feed/api/postings/p-feed')
  expect(blocked.status).toBe(HTTP_UNAUTHORIZED)
  expect(blocked.body).toMatchObject({ gate: 'sign-in' })
  expect((await get('/feed/api/postings/p-feed', await signIn('feed'))).status).toBe(HTTP_OK)
})

test('a posting resolves its external apply target to the ATS path with its on-view popups', async () => {
  const { status, body } = await get('/open/api/postings/p-ext')
  expect(status).toBe(HTTP_OK)
  expect(body.posting.id).toBe('p-ext')
  expect(body.applyTarget).toEqual({ mode: 'external', siteId: 'atlas', path: '/atlas/jobs/p-ext' })
  expect(body.popups.map((popup: { id: string }) => popup.id)).toEqual(['alert'])
  expect((await get('/atlas/api/postings/p-ext')).status).toBe(HTTP_OK)
  expect((await get('/open/api/postings/p-ats')).status).toBe(HTTP_NOT_FOUND)
})

test('an unavailable posting shows the cannot-put-you-forward message and refuses every application', async () => {
  const { status, body } = await get('/open/api/postings/p-gone')
  expect(status).toBe(HTTP_OK)
  expect(body.applyTarget).toEqual({ mode: 'unavailable', message: UNAVAILABLE_APPLY_MESSAGE })
  const cookie = await signIn('open')
  for (const request of [{ postingId: 'p-gone' }, { postingId: 'p-gone', flowId: quickFlow.id }]) {
    const refused = await post('/open/api/applications', request, cookie)
    expect(refused.status).toBe(HTTP_FORBIDDEN)
    expect(refused.body.error).toBe(UNAVAILABLE_APPLY_MESSAGE)
  }
  expect(store.events()).toEqual([])
})

test('an ATS application is recorded with fields, file names and timestamps only after confirm', async () => {
  const started = await post('/atlas/api/applications', { postingId: 'p-ats', employerId: 'acme' })
  expect(started.status).toBe(HTTP_OK)
  expect(started.body.step.id).toBe('resume')
  expect(started.body.flow.id).toBe(atsFlow.id)
  expect(started.body.state.values).toEqual({})
  const id: string = started.body.state.id

  const form = new FormData()
  form.append('cv', new File(['%PDF-1.4 fictional'], 'ada-resume.pdf', { type: 'application/pdf' }))
  const uploaded = await call(stepPath('atlas', id, 'resume'), { method: 'POST', body: form })
  expect(uploaded.status).toBe(HTTP_OK)
  expect(uploaded.body.state.values).toMatchObject({ cv: 'ada-resume.pdf', first: 'Parsed', email: 'parsed@example.test' })
  expect(uploaded.body.step.id).toBe('contact')

  const contact = new FormData()
  contact.append('first', 'Ada')
  contact.append('email', applicant.email)
  contact.append('relocate', 'on')
  const contacted = await call(stepPath('atlas', id, 'contact'), { method: 'POST', body: contact })
  expect(contacted.body.state.values).toMatchObject({ first: 'Ada', relocate: true })

  const robot = await post(stepPath('atlas', id, 'robot'), {})
  expect(robot.status).toBe(HTTP_BAD_REQUEST)
  expect(robot.body.errors).toHaveProperty('humanConfirmed')
  expect((await post(stepPath('atlas', id, 'robot'), { humanConfirmed: true })).status).toBe(HTTP_OK)

  const wrongCode = await post(stepPath('atlas', id, 'verify'), { code: '000000x' })
  expect(wrongCode.status).toBe(HTTP_BAD_REQUEST)
  expect(wrongCode.body.errors).toHaveProperty('code')

  const mailbox = await get(`/api/mailbox?email=${encodeURIComponent(applicant.email)}`)
  expect(mailbox.body.messages).toHaveLength(1)
  const [message] = mailbox.body.messages
  expect(message).toMatchObject({ to: applicant.email, siteId: 'atlas', applicationId: id, stepId: 'verify' })
  expect(message.code).toMatch(/^\d{6}$/)

  const verified = await post(stepPath('atlas', id, 'verify'), { code: message.code })
  expect(verified.body.step.kind).toBe('review')
  expect((await get('/api/submissions')).body.submissions).toEqual([])

  clock += MS_PER_MINUTE
  const confirmed = await post(`/atlas/api/applications/${encodeURIComponent(id)}/confirm`, {})
  expect(confirmed.status).toBe(HTTP_OK)
  expect(confirmed.body.state.status).toBe('submitted')

  const { body } = await get('/api/submissions')
  expect(body.submissions).toHaveLength(1)
  expect(body.submissions[0]).toMatchObject({
    siteId: 'atlas', postingId: 'p-ats', employerId: 'acme', applicantEmail: applicant.email, files: ['ada-resume.pdf'],
    values: { cv: 'ada-resume.pdf', first: 'Ada', email: applicant.email, relocate: true }, startedAt: T0,
    submittedAt: T0 + MS_PER_MINUTE,
  })
  expect(body.events.map((event: { type: string }) => event.type)).toContain('submitted')

  const again = await post(`/atlas/api/applications/${encodeURIComponent(id)}/confirm`, {})
  expect(again.status).toBe(HTTP_CONFLICT)
  const reapply = await post('/atlas/api/applications', { postingId: 'p-ats', employerId: 'acme' })
  expect(reapply.status).toBe(HTTP_CONFLICT)
  expect((await get(`/atlas/api/applications/${encodeURIComponent(id)}`)).body.state.status).toBe('submitted')
})

test('a board application needs sign-in, prefills from the profile and resumes the one in progress', async () => {
  const blocked = await post('/open/api/applications', { postingId: 'p-board' })
  expect(blocked.status).toBe(HTTP_UNAUTHORIZED)
  expect(blocked.body.gate).toBe('sign-in')

  const cookie = await signIn('open')
  const first = await post('/open/api/applications', { postingId: 'p-board' }, cookie)
  expect(first.status).toBe(HTTP_OK)
  expect(first.body.state).toMatchObject({ applicantEmail: applicant.email, values: { first: 'Ada' } })
  const second = await post('/open/api/applications', { postingId: 'p-board' }, cookie)
  expect(second.body.state.id).toBe(first.body.state.id)

  const abandoned = await post(`/open/api/applications/${encodeURIComponent(first.body.state.id)}/abandon`, {})
  expect(abandoned.body.state.status).toBe('abandoned')
  clock += MS_PER_MINUTE
  const fresh = await post('/open/api/applications', { postingId: 'p-board' }, cookie)
  expect(fresh.body.state.id).not.toBe(first.body.state.id)
})

test('a named flowId starts that flow of the site; an unknown one answers 400', async () => {
  const byDefault = await post('/atlas/api/applications', { postingId: 'p-ats' })
  expect(byDefault.body.flow.id).toBe(atsFlow.id)

  const named = await post('/atlas/api/applications', { postingId: 'p-ats', flowId: quickFlow.id })
  expect(named.status).toBe(HTTP_OK)
  expect(named.body.flow.id).toBe(quickFlow.id)
  expect(named.body.step.id).toBe('contact')
  expect(named.body.state.id).not.toBe(byDefault.body.state.id)

  const unknown = await post('/atlas/api/applications', { postingId: 'p-ats', flowId: 'missing' })
  expect(unknown.status).toBe(HTTP_BAD_REQUEST)
  expect(unknown.body.error).toContain('missing')
})

test('an expired application session answers 410', async () => {
  const started = await post('/atlas/api/applications', { postingId: 'p-ats' })
  clock += (TIMEOUT_MINUTES + 1) * MS_PER_MINUTE
  const form = new FormData()
  form.append('cv', new File(['x'], 'cv.pdf'))
  const { status, body } = await call(stepPath('atlas', started.body.state.id, 'resume'), { method: 'POST', body: form })
  expect(status).toBe(HTTP_GONE)
  expect(body.errors).toBeDefined()
  expect((await get(`/atlas/api/applications/${encodeURIComponent(started.body.state.id)}`)).body.state.status).toBe('expired')
})

test('a step refused by validation answers 400 with field errors', async () => {
  const started = await post('/atlas/api/applications', { postingId: 'p-ats' })
  const { status, body } = await post(stepPath('atlas', started.body.state.id, 'resume'), { values: { cv: 'cv.docx' } })
  expect(status).toBe(HTTP_BAD_REQUEST)
  expect(body.errors).toHaveProperty('cv')
  expect(body.error).toContain('Resume')
})

test('DELETE /api/submissions resets the store and keeps the seeded accounts', async () => {
  const cookie = await signIn('open')
  const started = await post('/open/api/applications', { postingId: 'p-board' }, cookie)
  await post(stepPath('open', started.body.state.id, 'contact'), { values: { first: 'Ada' } })
  await post(`/open/api/applications/${encodeURIComponent(started.body.state.id)}/confirm`, {})
  expect(store.submissions()).toHaveLength(1)

  const reset = await call('/api/submissions', { method: 'DELETE' })
  expect(reset.body).toEqual({ submissions: [], events: [] })
  expect(store.submissions()).toEqual([])
  await signIn('open')
})

test('GET /api/mailbox requires an email', async () => {
  expect((await get('/api/mailbox')).status).toBe(HTTP_BAD_REQUEST)
})

test('pages answer 503 until the client is built', async () => {
  const { status, body, headers } = await get('/open/jobs/p-board')
  expect(status).toBe(HTTP_SERVICE_UNAVAILABLE)
  expect(headers.get('content-type')).toContain('text/plain')
  expect(body).toBe(CLIENT_NOT_BUILT_MESSAGE)
})

test('pages serve files from publicDir and fall back to index.html for sites', async () => {
  writeFileSync(join(publicDir, 'index.html'), '<!doctype html><title>Test sites</title>')
  writeFileSync(join(publicDir, 'app.js'), 'console.log(1)')
  expect((await get('/')).body).toContain('Test sites')
  expect((await get('/open/jobs/p-board')).body).toContain('Test sites')
  expect((await get('/app.js')).body).toBe('console.log(1)')
  expect((await get('/open/app.js')).body).toBe('console.log(1)')
  expect((await get('/nowhere/page')).status).toBe(HTTP_NOT_FOUND)
  expect((await get('/%2e%2e/%2e%2e/etc/passwd')).status).toBe(HTTP_NOT_FOUND)
})
