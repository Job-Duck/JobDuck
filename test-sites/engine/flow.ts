import { createHash, randomUUID } from 'node:crypto'
import { MS_PER_MINUTE } from '../../src/engine/common/time'
import type { SubmissionStore } from './store'
import type {
  Account, Applicant, ApplicationState, FieldSpec, FieldValue, FlowEvent, FlowSpec, StepInput, StepSpec, Submission,
} from './types'

export const MIN_PASSWORD_LENGTH = 8
export const EMAIL_CODE_LENGTH = 6
export const DEFAULT_CODE_SEED = 20261202

export const STATE_ERROR_KEY = '_state'
export const STEP_ERROR_KEY = '_step'

export interface FlowContext {
  flow: FlowSpec
  store: SubmissionStore
  now: number
}

export interface StartOptions {
  siteId: string
  postingId: string
  employerId?: string
  applicantEmail: string
  profile?: Partial<Applicant>
  codeSeed?: number
}

export type FieldErrors = Record<string, string>

export type StepResult = { ok: true; state: ApplicationState } | { ok: false; state: ApplicationState; errors: FieldErrors }

export type ConfirmResult =
  | { ok: true; state: ApplicationState; submission: Submission }
  | { ok: false; state: ApplicationState; errors: FieldErrors }

const DECIMAL_BASE = 10
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const WEB_PROTOCOLS = new Set(['http:', 'https:'])
const IN_PROGRESS = 'in-progress' satisfies ApplicationState['status']
const REQUIRED_MESSAGE = 'is required'

const isReview = (step: StepSpec | undefined) => step?.kind === 'review'

const normalizeEmail = (email: string) => email.trim().toLowerCase()

export const hashPassword = (password: string) => createHash('sha256').update(password).digest('hex')

function record(ctx: FlowContext, state: ApplicationState, type: FlowEvent['type'], stepId?: string): void {
  ctx.store.addEvent({
    at: ctx.now, siteId: state.siteId, postingId: state.postingId, applicantEmail: state.applicantEmail, type,
    ...(stepId === undefined ? {} : { stepId }),
  })
}

const flowFields = (flow: FlowSpec): FieldSpec[] => flow.steps.flatMap((step) => step.fields ?? [])

function prefillValue(applicant: Partial<Applicant>, key: keyof Applicant): string | undefined {
  const value = applicant[key]
  if (value === undefined) return undefined
  return Array.isArray(value) ? value.join(', ') : String(value)
}

export function parseResume(flow: FlowSpec, state: ApplicationState, resume: Partial<Applicant>): ApplicationState {
  const values = { ...state.values }
  for (const field of flowFields(flow)) {
    if (!field.prefill || isFilled(values[field.id])) continue
    const value = prefillValue(resume, field.prefill)
    if (value !== undefined && value !== '') values[field.id] = value
  }
  return { ...state, values }
}

export function startApplication(ctx: FlowContext, options: StartOptions): ApplicationState {
  const applicantEmail = normalizeEmail(options.applicantEmail)
  const blank: ApplicationState = {
    id: randomUUID(),
    siteId: options.siteId,
    flowId: ctx.flow.id,
    postingId: options.postingId,
    ...(options.employerId === undefined ? {} : { employerId: options.employerId }),
    applicantEmail,
    status: IN_PROGRESS,
    stepIndex: 0,
    completedStepIds: [],
    values: {},
    codeSeed: options.codeSeed ?? DEFAULT_CODE_SEED,
    startedAt: ctx.now,
    lastActivityAt: ctx.now,
  }
  const state = options.profile ? parseResume(ctx.flow, blank, options.profile) : blank
  record(ctx, state, 'started')
  const first = ctx.flow.steps[0]
  if (first && isReview(first)) record(ctx, state, 'reached-review', first.id)
  return state
}

export const currentStep = (flow: FlowSpec, state: ApplicationState): StepSpec | undefined => flow.steps[state.stepIndex]

function seededNumber(seed: number, salt: string): number {
  const digest = createHash('sha256').update(`${seed}:${salt}`).digest()
  return digest.readUInt32BE(0)
}

export function issuedCode(state: ApplicationState): string {
  const modulus = DECIMAL_BASE ** EMAIL_CODE_LENGTH
  const salt = [state.siteId, state.postingId, state.employerId ?? '', state.applicantEmail, state.startedAt, state.stepIndex].join(':')
  return String(seededNumber(state.codeSeed, salt) % modulus).padStart(EMAIL_CODE_LENGTH, '0')
}

const isFilled = (value: FieldValue | undefined) => value !== undefined && value !== '' && value !== false

function isWebUrl(text: string): boolean {
  try {
    return WEB_PROTOCOLS.has(new URL(text).protocol)
  } catch {
    return false
  }
}

const isDate = (text: string) => DATE_PATTERN.test(text) && !Number.isNaN(Date.parse(text))

function fieldError(field: FieldSpec, value: FieldValue | undefined): string | undefined {
  if (!isFilled(value)) return field.required ? `${field.label} ${REQUIRED_MESSAGE}` : undefined
  if (field.kind === 'checkbox') return typeof value === 'boolean' ? undefined : `${field.label} must be checked or unchecked`
  if (typeof value !== 'string') return `${field.label} must be text`
  switch (field.kind) {
    case 'email': return EMAIL_PATTERN.test(value) ? undefined : `${field.label} must be an email address, got '${value}'`
    case 'url': return isWebUrl(value) ? undefined : `${field.label} must be an http(s) URL, got '${value}'`
    case 'date': return isDate(value) ? undefined : `${field.label} must be a date as YYYY-MM-DD, got '${value}'`
    case 'select':
    case 'radio':
      return field.options?.includes(value) ? undefined : `${field.label} must be one of: ${(field.options ?? []).join(', ')}`
    case 'file': return acceptsFile(field, value) ? undefined : `${field.label} must be one of: ${(field.accept ?? []).join(', ')}`
    default: return undefined
  }
}

function acceptsFile(field: FieldSpec, fileName: string): boolean {
  if (!field.accept?.length) return true
  const lower = fileName.toLowerCase()
  return field.accept.some((extension) => lower.endsWith(extension.toLowerCase()))
}

function formErrors(step: StepSpec, values: Record<string, FieldValue>): FieldErrors {
  const errors: FieldErrors = {}
  for (const field of step.fields ?? []) {
    const error = fieldError(field, values[field.id])
    if (error) errors[field.id] = error
  }
  return errors
}

function passwordErrors(input: StepInput): FieldErrors {
  const password = input.password ?? ''
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { password: `password must be at least ${MIN_PASSWORD_LENGTH} characters` }
  }
  return input.confirmPassword === password ? {} : { confirmPassword: 'passwords do not match' }
}

function accountScopeOf(ctx: FlowContext, state: ApplicationState): Pick<Account, 'siteId' | 'employerId'> {
  if (ctx.flow.accountScope !== 'employer') return { siteId: state.siteId }
  return { siteId: state.siteId, ...(state.employerId === undefined ? {} : { employerId: state.employerId }) }
}

function findAccount(ctx: FlowContext, state: ApplicationState, email: string): Account | undefined {
  const scope = accountScopeOf(ctx, state)
  return ctx.store.accounts().find((account) =>
    account.siteId === scope.siteId && account.employerId === scope.employerId && account.email === email)
}

function gateErrors(ctx: FlowContext, state: ApplicationState, step: StepSpec, input: StepInput): FieldErrors {
  switch (step.gate) {
    case 'human-check':
      return input.humanConfirmed === true ? {} : { humanConfirmed: 'a person must confirm this check' }
    case 'email-code':
      return input.code === issuedCode(state) ? {} : { code: 'the code does not match the one emailed' }
    case 'set-password':
      return passwordErrors(input)
    case 'sign-in': {
      const account = findAccount(ctx, state, normalizeEmail(input.email ?? ''))
      const valid = account !== undefined && account.passwordHash === hashPassword(input.password ?? '')
      return valid ? {} : { password: 'email or password is wrong' }
    }
    case 'create-account': {
      const email = normalizeEmail(input.email ?? '')
      if (!EMAIL_PATTERN.test(email)) return { email: `email must be an email address, got '${input.email ?? ''}'` }
      if (findAccount(ctx, state, email)) return { email: 'an account with this email already exists; sign in instead' }
      return passwordErrors(input)
    }
    default:
      return { [STEP_ERROR_KEY]: `step ${step.id} names no gate` }
  }
}

function createAccount(ctx: FlowContext, state: ApplicationState, input: StepInput): void {
  ctx.store.addAccount({
    ...accountScopeOf(ctx, state), email: normalizeEmail(input.email ?? ''), passwordHash: hashPassword(input.password ?? ''),
  })
}

function expireIfStale(ctx: FlowContext, state: ApplicationState): ApplicationState {
  const timeout = ctx.flow.sessionTimeoutMinutes
  if (timeout === undefined || ctx.now - state.lastActivityAt <= timeout * MS_PER_MINUTE) return state
  const expired: ApplicationState = { ...state, status: 'expired' }
  record(ctx, expired, 'expired', currentStep(ctx.flow, state)?.id)
  return expired
}

function activeState(ctx: FlowContext, state: ApplicationState): StepResult {
  if (state.status !== IN_PROGRESS) {
    return { ok: false, state, errors: { [STATE_ERROR_KEY]: `this application is ${state.status}; start a new one` } }
  }
  const checked = expireIfStale(ctx, state)
  if (checked.status === 'expired') {
    return { ok: false, state: checked, errors: { [STATE_ERROR_KEY]: 'the session expired; start the application again' } }
  }
  return { ok: true, state: checked }
}

function advance(ctx: FlowContext, state: ApplicationState, step: StepSpec, values: Record<string, FieldValue>): ApplicationState {
  const next: ApplicationState = {
    ...state,
    values,
    stepIndex: state.stepIndex + 1,
    completedStepIds: [...state.completedStepIds, step.id],
    lastActivityAt: ctx.now,
  }
  record(ctx, next, step.kind === 'gate' ? 'gate-passed' : 'step-completed', step.id)
  const upcoming = currentStep(ctx.flow, next)
  if (upcoming && isReview(upcoming)) record(ctx, next, 'reached-review', upcoming.id)
  return next
}

export function submitStep(ctx: FlowContext, state: ApplicationState, stepId: string, input: StepInput = {}): StepResult {
  const active = activeState(ctx, state)
  if (!active.ok) return active
  const step = currentStep(ctx.flow, active.state)
  if (!step || step.id !== stepId) {
    const expected = step ? `complete step ${step.id} first` : 'every step is complete'
    return { ok: false, state: active.state, errors: { [STEP_ERROR_KEY]: `cannot submit step ${stepId}: ${expected}` } }
  }
  if (isReview(step)) {
    return { ok: false, state: active.state, errors: { [STEP_ERROR_KEY]: 'the review step is completed by confirming the submission' } }
  }
  if (step.kind === 'gate') {
    const errors = gateErrors(ctx, active.state, step, input)
    if (Object.keys(errors).length > 0) return { ok: false, state: active.state, errors }
    if (step.gate === 'create-account') createAccount(ctx, active.state, input)
    return { ok: true, state: advance(ctx, active.state, step, active.state.values) }
  }
  const values = { ...active.state.values, ...input.values }
  const errors = formErrors(step, values)
  if (Object.keys(errors).length > 0) return { ok: false, state: active.state, errors }
  const uploaded = (step.fields ?? []).some((field) => field.kind === 'file' && isFilled(input.values?.[field.id]))
  const parsed = step.parsesResume && uploaded && input.resume
    ? parseResume(ctx.flow, { ...active.state, values }, input.resume)
    : { ...active.state, values }
  return { ok: true, state: advance(ctx, active.state, step, parsed.values) }
}

const sameApplication = (submission: Submission, state: ApplicationState) =>
  submission.siteId === state.siteId && submission.postingId === state.postingId
  && submission.employerId === state.employerId && submission.applicantEmail === state.applicantEmail

function uploadedFiles(flow: FlowSpec, values: Record<string, FieldValue>): string[] {
  return flowFields(flow)
    .filter((field) => field.kind === 'file')
    .map((field) => values[field.id])
    .filter((value): value is string => typeof value === 'string' && value !== '')
}

export function confirmSubmission(ctx: FlowContext, state: ApplicationState): ConfirmResult {
  const active = activeState(ctx, state)
  if (!active.ok) return active
  const step = currentStep(ctx.flow, active.state)
  if (!step || !isReview(step)) {
    return { ok: false, state: active.state, errors: { [STEP_ERROR_KEY]: `complete step ${step?.id ?? '?'} before confirming` } }
  }
  if (ctx.store.submissions().some((submission) => sameApplication(submission, active.state))) {
    record(ctx, active.state, 'duplicate-rejected', step.id)
    return { ok: false, state: active.state, errors: { [STATE_ERROR_KEY]: 'you have already applied to this job' } }
  }
  const submission: Submission = {
    id: active.state.id,
    siteId: active.state.siteId,
    flowId: active.state.flowId,
    postingId: active.state.postingId,
    ...(active.state.employerId === undefined ? {} : { employerId: active.state.employerId }),
    applicantEmail: active.state.applicantEmail,
    values: active.state.values,
    files: uploadedFiles(ctx.flow, active.state.values),
    startedAt: active.state.startedAt,
    submittedAt: ctx.now,
  }
  ctx.store.addSubmission(submission)
  const submitted: ApplicationState = {
    ...active.state, status: 'submitted', completedStepIds: [...active.state.completedStepIds, step.id], lastActivityAt: ctx.now,
  }
  record(ctx, submitted, 'submitted', step.id)
  return { ok: true, state: submitted, submission }
}

export function abandonApplication(ctx: FlowContext, state: ApplicationState): ApplicationState {
  if (state.status !== IN_PROGRESS) return state
  const abandoned: ApplicationState = { ...state, status: 'abandoned', lastActivityAt: ctx.now }
  record(ctx, abandoned, 'abandoned', currentStep(ctx.flow, state)?.id)
  return abandoned
}
