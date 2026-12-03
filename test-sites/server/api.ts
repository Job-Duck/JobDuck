import {
  HTTP_BAD_REQUEST, HTTP_CONFLICT, HTTP_FORBIDDEN, HTTP_GONE, HTTP_METHOD_NOT_ALLOWED, HTTP_NOT_FOUND, HTTP_OK, HTTP_UNAUTHORIZED,
} from '../../src/engine/common/http-status'
import {
  type BoardAction, type BoardQuery, UNAVAILABLE_APPLY_MESSAGE, applyTarget, gateFor, popupsFor, recommend,
  searchPostings,
} from '../engine/board'
import {
  type FieldErrors, abandonApplication, confirmSubmission, currentStep, hashPassword, startApplication, submitStep,
} from '../engine/flow'
import { BOARD_FILTERS } from '../engine/schema'
import type { SubmissionStore } from '../engine/store'
import type {
  Account, Applicant, ApplicationState, BoardSpec, FieldValue, FlowSpec, Posting, SiteConfig, StepInput, StepSpec,
} from '../engine/types'
import type { ApplicationBook, TrackedApplication } from './applications'
import { RequestError, json, jsonError } from './respond'
import type { Session, Sessions } from './sessions'

export interface ApiContext {
  sites: ReadonlyMap<string, SiteConfig>
  postings: ReadonlyMap<string, Posting>
  flowForPosting: (site: SiteConfig, posting: Posting) => FlowSpec | undefined
  applicant: Applicant
  resumeParse: Partial<Applicant>
  store: SubmissionStore
  sessions: Sessions
  book: ApplicationBook
  now: () => number
  seedAccounts: () => void
}

export interface SiteSummary {
  id: string
  name: string
  kind: SiteConfig['kind']
  tagline: string
  mimics: string
}

export interface ApplicationView {
  state: ApplicationState
  flow: FlowSpec
  step: StepSpec | null
}

const CAREERS_PAGE: BoardSpec = { layout: 'search', signIn: 'none', popups: [], filters: [...BOARD_FILTERS] }
const GATE_KEYS = ['code', 'email', 'password', 'confirmPassword'] as const
const CHECKED_VALUES = new Set(['true', 'on'])
const MULTIPART = 'multipart/form-data'
const POST = 'POST'

const boardOf = (site: SiteConfig) => site.board ?? CAREERS_PAGE
const normalizeEmail = (email: string) => email.trim().toLowerCase()
const methodNotAllowed = (request: Request) =>
  new RequestError(HTTP_METHOD_NOT_ALLOWED, `${request.method} is not allowed on ${new URL(request.url).pathname}`)

function requireMethod(request: Request, method: string): void {
  if (request.method !== method) throw methodNotAllowed(request)
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text()
  if (text.trim() === '') return {}
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    throw new RequestError(HTTP_BAD_REQUEST, 'the request body must be JSON')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new RequestError(HTTP_BAD_REQUEST, 'the request body must be a JSON object')
  }
  return body as Record<string, unknown>
}

function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new RequestError(HTTP_BAD_REQUEST, `${key} must be a string, got ${JSON.stringify(value)}`)
  return value
}

function requiredString(body: Record<string, unknown>, key: string): string {
  const value = optionalString(body, key)
  if (value === undefined || value.trim() === '') throw new RequestError(HTTP_BAD_REQUEST, `${key} is required`)
  return value
}

function enforceGate(site: SiteConfig, action: BoardAction, session: Session | undefined): void {
  if (gateFor(boardOf(site), action, session !== undefined)) {
    throw new RequestError(HTTP_UNAUTHORIZED, `sign in to ${site.name} to ${action}`, { gate: 'sign-in' })
  }
}

const sitePostings = (ctx: ApiContext, site: SiteConfig) =>
  site.postings.map((id) => ctx.postings.get(id)).filter((posting): posting is Posting => posting !== undefined)

function sitePosting(ctx: ApiContext, site: SiteConfig, postingId: string): Posting {
  const posting = ctx.postings.get(postingId)
  const listed = site.postings.includes(postingId)
  const hosted = posting?.apply.mode === 'external' && posting.apply.siteId === site.id
  if (!posting || !(listed || hosted)) throw new RequestError(HTTP_NOT_FOUND, `posting ${postingId} is not on ${site.name}`)
  return posting
}

const NUMBER_FILTERS = ['postedWithinDays', 'salaryMin', 'page'] as const
const TEXT_FILTERS = ['keyword', 'location', 'employmentType', 'level'] as const

function parseBoardQuery(params: URLSearchParams): BoardQuery {
  const query: BoardQuery = {}
  for (const key of TEXT_FILTERS) {
    const value = params.get(key)
    if (value) query[key] = value
  }
  for (const key of NUMBER_FILTERS) {
    const value = params.get(key)
    if (!value) continue
    const number = Number(value)
    if (!Number.isFinite(number)) throw new RequestError(HTTP_BAD_REQUEST, `${key} must be a number, got '${value}'`)
    query[key] = number
  }
  const remote = params.get('remote')
  if (remote) {
    if (remote !== 'true' && remote !== 'false') {
      throw new RequestError(HTTP_BAD_REQUEST, `remote must be true or false, got '${remote}'`)
    }
    query.remote = remote === 'true'
  }
  return query
}

export const viewOf = ({ state, flow }: TrackedApplication): ApplicationView =>
  ({ state, flow, step: currentStep(flow, state) ?? null })

const errorSummary = (errors: FieldErrors) => Object.values(errors).join('; ')

function findSiteAccount(ctx: ApiContext, site: SiteConfig, email: string, password: string): Account | undefined {
  const passwordHash = hashPassword(password)
  return ctx.store.accounts().find((account) => account.siteId === site.id && account.employerId === undefined
    && account.email === email && account.passwordHash === passwordHash)
}

async function signIn(ctx: ApiContext, request: Request, site: SiteConfig): Promise<Response> {
  requireMethod(request, POST)
  const body = await readJson(request)
  const email = normalizeEmail(requiredString(body, 'email'))
  const password = requiredString(body, 'password')
  if (!findSiteAccount(ctx, site, email, password)) {
    return jsonError(HTTP_UNAUTHORIZED, 'email or password is wrong', { errors: { password: 'email or password is wrong' } })
  }
  return json({ signedIn: true, email }, HTTP_OK, { 'Set-Cookie': ctx.sessions.signIn(site.id, email) })
}

function signOut(ctx: ApiContext, request: Request, site: SiteConfig): Response {
  requireMethod(request, POST)
  return json({ signedIn: false }, HTTP_OK, { 'Set-Cookie': ctx.sessions.signOut(request, site.id) })
}

function postingDetail(ctx: ApiContext, site: SiteConfig, postingId: string, session: Session | undefined): Response {
  const posting = sitePosting(ctx, site, postingId)
  enforceGate(site, 'view', session)
  return json({ posting, applyTarget: applyTarget(posting), popups: popupsFor(boardOf(site), 'on-view') })
}

function recommendations(ctx: ApiContext, site: SiteConfig, session: Session | undefined): Response {
  if (boardOf(site).layout !== 'feed') throw new RequestError(HTTP_NOT_FOUND, `${site.name} has no recommendation feed`)
  enforceGate(site, 'search', session)
  return json({ results: recommend(sitePostings(ctx, site), ctx.applicant) })
}

function employerOf(site: SiteConfig, employerId: string | undefined): string | undefined {
  if (employerId === undefined) return undefined
  if (!site.employers?.some((employer) => employer.id === employerId)) {
    throw new RequestError(HTTP_BAD_REQUEST, `employer ${employerId} is not on ${site.name}`)
  }
  return employerId
}

function namedFlow(site: SiteConfig, flowId: string | undefined): FlowSpec | undefined {
  if (flowId === undefined) return undefined
  const flow = site.flows.find((candidate) => candidate.id === flowId)
  if (!flow) {
    const known = site.flows.map((candidate) => candidate.id).join(', ')
    throw new RequestError(HTTP_BAD_REQUEST, `flow ${flowId} is not on ${site.name}; use one of: ${known}`)
  }
  return flow
}

async function startOrResume(ctx: ApiContext, request: Request, site: SiteConfig, session: Session | undefined): Promise<Response> {
  const body = await readJson(request)
  const posting = sitePosting(ctx, site, requiredString(body, 'postingId'))
  enforceGate(site, 'apply', session)
  if (posting.apply.mode === 'unavailable') throw new RequestError(HTTP_FORBIDDEN, UNAVAILABLE_APPLY_MESSAGE)
  const employerId = employerOf(site, optionalString(body, 'employerId'))
  const requestedFlow = namedFlow(site, optionalString(body, 'flowId'))
  const applicantEmail = normalizeEmail(session?.email ?? ctx.applicant.email)
  const match = { siteId: site.id, postingId: posting.id, employerId, applicantEmail }
  const existing = ctx.book.findInProgress(match)
  if (existing && (!requestedFlow || existing.flow.id === requestedFlow.id)) return json(viewOf(existing))
  const applied = ctx.store.submissions().some((submission) => submission.siteId === site.id
    && submission.postingId === posting.id && submission.employerId === employerId && submission.applicantEmail === applicantEmail)
  if (applied) throw new RequestError(HTTP_CONFLICT, `you have already applied to ${posting.title} on ${site.name}`)
  const flow = requestedFlow ?? ctx.flowForPosting(site, posting)
  if (!flow) throw new RequestError(HTTP_BAD_REQUEST, `posting ${posting.id} has no application flow on ${site.name}`)
  const now = ctx.now()
  const state = startApplication({ flow, store: ctx.store, now }, {
    siteId: site.id, postingId: posting.id, applicantEmail,
    ...(employerId === undefined ? {} : { employerId }),
    ...(site.kind === 'board' ? { profile: ctx.applicant } : {}),
  })
  const tracked = { state, flow }
  ctx.book.save(tracked, now)
  return json(viewOf(tracked))
}

type MultipartForm = Awaited<ReturnType<Request['formData']>>
type MultipartEntry = NonNullable<ReturnType<MultipartForm['get']>>

function multipartValue(step: StepSpec | undefined, key: string, value: MultipartEntry): FieldValue {
  if (typeof value !== 'string') return value.name
  const field = step?.fields?.find((candidate) => candidate.id === key)
  return field?.kind === 'checkbox' ? CHECKED_VALUES.has(value) : value
}

async function multipartInput(request: Request, step: StepSpec | undefined): Promise<StepInput> {
  let form: MultipartForm
  try {
    form = await request.formData()
  } catch {
    throw new RequestError(HTTP_BAD_REQUEST, 'the request body must be valid multipart form data')
  }
  if (step?.kind === 'gate') {
    const input: StepInput = {}
    for (const key of GATE_KEYS) {
      const value = form.get(key)
      if (typeof value === 'string') input[key] = value
    }
    const human = form.get('humanConfirmed')
    if (typeof human === 'string') input.humanConfirmed = CHECKED_VALUES.has(human)
    return input
  }
  const values: Record<string, FieldValue> = {}
  for (const [key, value] of form.entries()) values[key] = multipartValue(step, key, value)
  return { values }
}

function jsonValues(body: Record<string, unknown>): Record<string, FieldValue> | undefined {
  const { values } = body
  if (values === undefined) return undefined
  if (typeof values !== 'object' || values === null || Array.isArray(values)) {
    throw new RequestError(HTTP_BAD_REQUEST, 'values must be an object of field ids to text or true/false')
  }
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== 'string' && typeof value !== 'boolean') {
      throw new RequestError(HTTP_BAD_REQUEST, `values.${key} must be text or true/false, got ${JSON.stringify(value)}`)
    }
  }
  return values as Record<string, FieldValue>
}

async function jsonInput(request: Request): Promise<StepInput> {
  const body = await readJson(request)
  const input: StepInput = {}
  const values = jsonValues(body)
  if (values) input.values = values
  for (const key of GATE_KEYS) {
    const value = optionalString(body, key)
    if (value !== undefined) input[key] = value
  }
  if (body.humanConfirmed !== undefined) {
    if (typeof body.humanConfirmed !== 'boolean') throw new RequestError(HTTP_BAD_REQUEST, 'humanConfirmed must be true or false')
    input.humanConfirmed = body.humanConfirmed
  }
  return input
}

function failure(state: ApplicationState, errors: FieldErrors, otherStatus: number): Response {
  const status = state.status === 'expired' ? HTTP_GONE : otherStatus
  return jsonError(status, errorSummary(errors), { errors })
}

async function submitApplicationStep(
  ctx: ApiContext, request: Request, tracked: TrackedApplication, stepId: string,
): Promise<Response> {
  const step = currentStep(tracked.flow, tracked.state)
  const isMultipart = (request.headers.get('content-type') ?? '').startsWith(MULTIPART)
  const input = isMultipart ? await multipartInput(request, step) : await jsonInput(request)
  if (step?.id === stepId && step.parsesResume) input.resume = ctx.resumeParse
  const now = ctx.now()
  const result = submitStep({ flow: tracked.flow, store: ctx.store, now }, tracked.state, stepId, input)
  const next = { state: result.state, flow: tracked.flow }
  ctx.book.save(next, now)
  return result.ok ? json(viewOf(next)) : failure(result.state, result.errors, HTTP_BAD_REQUEST)
}

function confirmFailureStatus(tracked: TrackedApplication): number {
  const { state, flow } = tracked
  if (state.status !== 'in-progress') return HTTP_CONFLICT
  return currentStep(flow, state)?.kind === 'review' ? HTTP_CONFLICT : HTTP_BAD_REQUEST
}

function confirmApplication(ctx: ApiContext, tracked: TrackedApplication): Response {
  const now = ctx.now()
  const result = confirmSubmission({ flow: tracked.flow, store: ctx.store, now }, tracked.state)
  const next = { state: result.state, flow: tracked.flow }
  ctx.book.save(next, now)
  if (result.ok) return json({ ...viewOf(next), submission: result.submission })
  return failure(result.state, result.errors, confirmFailureStatus(tracked))
}

function abandon(ctx: ApiContext, tracked: TrackedApplication): Response {
  const now = ctx.now()
  const next = { state: abandonApplication({ flow: tracked.flow, store: ctx.store, now }, tracked.state), flow: tracked.flow }
  ctx.book.save(next, now)
  return json(viewOf(next))
}

function trackedApplication(ctx: ApiContext, site: SiteConfig, encodedId: string): TrackedApplication {
  const id = decodeURIComponent(encodedId)
  const tracked = ctx.book.get(id)
  if (!tracked || tracked.state.siteId !== site.id) throw new RequestError(HTTP_NOT_FOUND, `no application ${id} on ${site.name}`)
  return tracked
}

async function applicationRoute(ctx: ApiContext, request: Request, site: SiteConfig, rest: string[]): Promise<Response> {
  const [encodedId, action, stepId, ...extra] = rest
  if (encodedId === undefined) throw new RequestError(HTTP_NOT_FOUND, 'name an application id')
  const tracked = trackedApplication(ctx, site, encodedId)
  if (action === undefined) {
    requireMethod(request, 'GET')
    return json(viewOf(tracked))
  }
  requireMethod(request, POST)
  if (action === 'steps' && stepId !== undefined && extra.length === 0) {
    return submitApplicationStep(ctx, request, tracked, decodeURIComponent(stepId))
  }
  if (stepId === undefined && action === 'confirm') return confirmApplication(ctx, tracked)
  if (stepId === undefined && action === 'abandon') return abandon(ctx, tracked)
  throw new RequestError(HTTP_NOT_FOUND, `no application action ${rest.slice(1).join('/')}`)
}

function siteView(site: SiteConfig, session: Session | undefined) {
  return { ...site, signedIn: session !== undefined, ...(session ? { email: session.email } : {}) }
}

async function getRoute(ctx: ApiContext, request: Request, site: SiteConfig, path: string[]): Promise<Response> {
  const session = ctx.sessions.read(request, site.id)
  const [resource, id, ...extra] = path
  if (extra.length > 0) throw new RequestError(HTTP_NOT_FOUND, `no API route /${site.id}/api/${path.join('/')}`)
  if (resource === 'site' && id === undefined) return json(siteView(site, session))
  if (resource === 'recommendations' && id === undefined) return recommendations(ctx, site, session)
  if (resource === 'postings' && id !== undefined) return postingDetail(ctx, site, decodeURIComponent(id), session)
  if (resource === 'postings') {
    enforceGate(site, 'search', session)
    return json(searchPostings(boardOf(site), sitePostings(ctx, site), parseBoardQuery(new URL(request.url).searchParams)))
  }
  throw new RequestError(HTTP_NOT_FOUND, `no API route /${site.id}/api/${path.join('/')}`)
}

export async function handleSiteApi(ctx: ApiContext, request: Request, site: SiteConfig, path: string[]): Promise<Response> {
  const [resource, ...rest] = path
  if (resource === 'applications' && rest.length > 0) return applicationRoute(ctx, request, site, rest)
  if (resource === 'applications') {
    requireMethod(request, POST)
    return startOrResume(ctx, request, site, ctx.sessions.read(request, site.id))
  }
  if (resource === 'sign-in' && rest.length === 0) return signIn(ctx, request, site)
  if (resource === 'sign-out' && rest.length === 0) return signOut(ctx, request, site)
  if (request.method !== 'GET') throw methodNotAllowed(request)
  return getRoute(ctx, request, site, path)
}

const summaryOf = ({ id, name, kind, tagline, mimics }: SiteConfig): SiteSummary => ({ id, name, kind, tagline, mimics })

function submissions(ctx: ApiContext, request: Request): Response {
  if (request.method === 'DELETE') {
    ctx.store.reset()
    ctx.book.clear()
    ctx.seedAccounts()
  } else {
    requireMethod(request, 'GET')
  }
  return json({ submissions: ctx.store.submissions(), events: ctx.store.events() })
}

function mailbox(ctx: ApiContext, request: Request): Response {
  requireMethod(request, 'GET')
  const email = new URL(request.url).searchParams.get('email')
  if (!email) throw new RequestError(HTTP_BAD_REQUEST, 'email is required, as /api/mailbox?email=<address>')
  return json({ email: normalizeEmail(email), messages: ctx.book.mailFor(email) })
}

export function handleGlobalApi(ctx: ApiContext, request: Request, path: string[]): Response {
  const route = path.join('/')
  if (route === 'sites') {
    requireMethod(request, 'GET')
    return json({ sites: [...ctx.sites.values()].map(summaryOf) })
  }
  if (route === 'submissions') return submissions(ctx, request)
  if (route === 'mailbox') return mailbox(ctx, request)
  throw new RequestError(HTTP_NOT_FOUND, `no API route /api/${route}`)
}
