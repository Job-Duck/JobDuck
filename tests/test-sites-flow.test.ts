import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'bun:test'
import { MS_PER_MINUTE } from '../src/engine/common/time'
import {
  type FlowContext, MIN_PASSWORD_LENGTH, abandonApplication, confirmSubmission, hashPassword, issuedCode, startApplication,
  submitStep,
} from '../test-sites/engine/flow'
import { validateSite } from '../test-sites/engine/schema'
import { type SubmissionStore, createJsonFileStore, createMemoryStore } from '../test-sites/engine/store'
import type { ApplicationState, FlowSpec, Posting, SiteConfig, StepInput } from '../test-sites/engine/types'

const T0 = Date.UTC(2026, 11, 2)

const flow: FlowSpec = {
  id: 'standard',
  sessionTimeoutMinutes: 30,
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
        { id: 'site', label: 'Portfolio', kind: 'url', prefill: 'portfolioUrl' },
        { id: 'skills', label: 'Skills', kind: 'textarea', prefill: 'skills' },
        { id: 'auth', label: 'Authorized', kind: 'radio', required: true, options: ['yes', 'no'] },
      ],
    },
    { id: 'robot', title: 'Are you human?', kind: 'gate', gate: 'human-check' },
    { id: 'verify', title: 'Verify email', kind: 'gate', gate: 'email-code' },
    { id: 'review', title: 'Review', kind: 'review', confirm: 'Submit application' },
  ],
}

const resume = { firstName: 'Ada', email: 'ada@example.test', portfolioUrl: 'https://ada.example.test', skills: ['ts', 'sql'] }

function context(store: SubmissionStore = createMemoryStore(), now = T0, spec: FlowSpec = flow): FlowContext {
  return { flow: spec, store, now }
}

function start(ctx: FlowContext, email = 'ada@example.test'): ApplicationState {
  return startApplication(ctx, { siteId: 'acme-jobs', postingId: 'p1', applicantEmail: email })
}

function step(ctx: FlowContext, state: ApplicationState, stepId: string, input: StepInput): ApplicationState {
  const result = submitStep(ctx, state, stepId, input)
  if (!result.ok) throw new Error(`step ${stepId} failed: ${JSON.stringify(result.errors)}`)
  return result.state
}

function walkToReview(ctx: FlowContext, email = 'ada@example.test'): ApplicationState {
  let state = start(ctx, email)
  state = step(ctx, state, 'resume', { values: { cv: 'ada.pdf' }, resume })
  state = step(ctx, state, 'contact', { values: { auth: 'yes', email } })
  state = step(ctx, state, 'robot', { humanConfirmed: true })
  return step(ctx, state, 'verify', { code: issuedCode(state) })
}

test('two applications started in the same millisecond for the same site, posting and email get distinct ids', () => {
  const ctx = context()
  const first = start(ctx)
  const second = start(ctx)
  expect(second.id).not.toBe(first.id)
})

test('walks form, gate and review steps in order and records each event', () => {
  const ctx = context()
  const state = walkToReview(ctx)
  expect(state.completedStepIds).toEqual(['resume', 'contact', 'robot', 'verify'])
  expect(ctx.store.events().map((event) => event.type)).toEqual([
    'started', 'step-completed', 'step-completed', 'gate-passed', 'gate-passed', 'reached-review',
  ])
})

test('rejects a step submitted out of order', () => {
  const ctx = context()
  const result = submitStep(ctx, start(ctx), 'contact', { values: { first: 'Ada', email: 'a@b.test', auth: 'yes' } })
  expect(result.ok).toBe(false)
  if (!result.ok) expect(result.errors._step).toContain('complete step resume first')
})

test('rejects missing required and malformed fields', () => {
  const ctx = context()
  const state = step(ctx, start(ctx), 'resume', { values: { cv: 'cv.pdf' } })
  const result = submitStep(ctx, state, 'contact', { values: { email: 'not-an-email', site: 'ftp://x', auth: 'maybe' } })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(Object.keys(result.errors).sort()).toEqual(['auth', 'email', 'first', 'site'])
  expect(result.state.stepIndex).toBe(1)
})

test('rejects a file of a type the field does not accept', () => {
  const ctx = context()
  const result = submitStep(ctx, start(ctx), 'resume', { values: { cv: 'cv.exe' } })
  expect(result.ok).toBe(false)
  if (!result.ok) expect(result.errors.cv).toContain('.pdf')
})

test('uploading on a resume-parsing step prefills every field with a prefill key', () => {
  const ctx = context()
  const state = step(ctx, start(ctx), 'resume', { values: { cv: 'ada.pdf' }, resume })
  expect(state.values).toMatchObject({
    cv: 'ada.pdf', first: 'Ada', email: 'ada@example.test', site: 'https://ada.example.test', skills: 'ts, sql',
  })
  expect(state.values.auth).toBeUndefined()
})

test('a profile on file prefills at start, without overriding values the applicant typed', () => {
  const ctx = context()
  const state = startApplication(ctx, { siteId: 's', postingId: 'p1', applicantEmail: 'ada@example.test', profile: resume })
  expect(state.values.first).toBe('Ada')
  const typed = step(ctx, state, 'resume', { values: { cv: 'a.pdf' }, resume: { firstName: 'Other' } })
  expect(typed.values.first).toBe('Ada')
})

test('human-check passes only on an explicit confirmation', () => {
  const ctx = context()
  let state = step(ctx, start(ctx), 'resume', { values: { cv: 'cv.pdf' }, resume })
  state = step(ctx, state, 'contact', { values: { auth: 'no' } })
  expect(submitStep(ctx, state, 'robot', {}).ok).toBe(false)
  expect(submitStep(ctx, state, 'robot', { humanConfirmed: false }).ok).toBe(false)
  expect(submitStep(ctx, state, 'robot', { humanConfirmed: true }).ok).toBe(true)
})

test('email-code passes only on the issued code, which is deterministic for a seed', () => {
  const ctx = context()
  let state = step(ctx, start(ctx), 'resume', { values: { cv: 'cv.pdf' }, resume })
  state = step(ctx, state, 'contact', { values: { auth: 'no' } })
  state = step(ctx, state, 'robot', { humanConfirmed: true })
  const code = issuedCode(state)
  expect(code).toMatch(/^\d{6}$/)
  expect(issuedCode(walkToReviewStateAtVerify())).toBe(code)
  const wrong = code === '000000' ? '000001' : '000000'
  expect(submitStep(ctx, state, 'verify', { code: wrong }).ok).toBe(false)
  expect(submitStep(ctx, state, 'verify', {}).ok).toBe(false)
  expect(submitStep(ctx, state, 'verify', { code }).ok).toBe(true)
})

function walkToReviewStateAtVerify(): ApplicationState {
  const ctx = context()
  let state = step(ctx, start(ctx), 'resume', { values: { cv: 'cv.pdf' }, resume })
  state = step(ctx, state, 'contact', { values: { auth: 'no' } })
  return step(ctx, state, 'robot', { humanConfirmed: true })
}

const accountFlow: FlowSpec = {
  id: 'account',
  accountScope: 'employer',
  steps: [
    { id: 'create', title: 'Create account', kind: 'gate', gate: 'create-account' },
    { id: 'password', title: 'Set password', kind: 'gate', gate: 'set-password' },
    { id: 'review', title: 'Review', kind: 'review' },
  ],
}

test('set-password needs a password of minimum length and a matching confirmation', () => {
  const ctx = context(createMemoryStore(), T0, accountFlow)
  const state = step(ctx, start(ctx), 'create', { email: 'ada@example.test', password: 'longenough', confirmPassword: 'longenough' })
  const short = 'x'.repeat(MIN_PASSWORD_LENGTH - 1)
  const exact = 'x'.repeat(MIN_PASSWORD_LENGTH)
  expect(submitStep(ctx, state, 'password', { password: short, confirmPassword: short }).ok).toBe(false)
  expect(submitStep(ctx, state, 'password', { password: exact, confirmPassword: `${exact}y` }).ok).toBe(false)
  expect(submitStep(ctx, state, 'password', { password: exact }).ok).toBe(false)
  expect(submitStep(ctx, state, 'password', { password: exact, confirmPassword: exact }).ok).toBe(true)
})

test('create-account stores a scoped account and refuses a second one; sign-in checks the store', () => {
  const store = createMemoryStore()
  const ctx = context(store, T0, accountFlow)
  const input = { email: 'Ada@Example.test', password: 'longenough', confirmPassword: 'longenough' }
  const started = () => startApplication(ctx, { siteId: 'ats', postingId: 'p1', employerId: 'acme', applicantEmail: 'ada@example.test' })
  step(ctx, started(), 'create', input)
  expect(store.accounts()).toEqual([
    { siteId: 'ats', employerId: 'acme', email: 'ada@example.test', passwordHash: hashPassword('longenough') },
  ])
  expect(submitStep(ctx, started(), 'create', input).ok).toBe(false)

  const signInFlow: FlowSpec = { ...accountFlow, steps: [{ id: 'in', title: 'Sign in', kind: 'gate', gate: 'sign-in' }, accountFlow.steps[2]!] }
  const signIn = context(store, T0, signInFlow)
  const state = (employerId: string) =>
    startApplication(signIn, { siteId: 'ats', postingId: 'p1', employerId, applicantEmail: 'ada@example.test' })
  expect(submitStep(signIn, state('acme'), 'in', { email: 'ada@example.test', password: 'wrongpass' }).ok).toBe(false)
  expect(submitStep(signIn, state('globex'), 'in', { email: 'ada@example.test', password: 'longenough' }).ok).toBe(false)
  expect(submitStep(signIn, state('acme'), 'in', { email: 'ada@example.test', password: 'longenough' }).ok).toBe(true)
})

test('reaching review creates no submission; only confirmSubmission does', () => {
  const ctx = context()
  const state = walkToReview(ctx)
  expect(ctx.store.submissions()).toEqual([])
  expect(submitStep(ctx, state, 'review', {}).ok).toBe(false)
  expect(ctx.store.submissions()).toEqual([])
  const result = confirmSubmission({ ...ctx, now: T0 + MS_PER_MINUTE }, state)
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.state.status).toBe('submitted')
  expect(result.submission).toMatchObject({
    siteId: 'acme-jobs', flowId: 'standard', postingId: 'p1', applicantEmail: 'ada@example.test', files: ['ada.pdf'],
    startedAt: T0, submittedAt: T0 + MS_PER_MINUTE,
  })
  expect(ctx.store.submissions()).toEqual([result.submission])
  expect(confirmSubmission(ctx, result.state).ok).toBe(false)
})

test('confirmSubmission refuses before the review step', () => {
  const ctx = context()
  const result = confirmSubmission(ctx, start(ctx))
  expect(result.ok).toBe(false)
  expect(ctx.store.submissions()).toEqual([])
})

test('a second application by the same email to the same posting is rejected and recorded', () => {
  const ctx = context()
  expect(confirmSubmission(ctx, walkToReview(ctx)).ok).toBe(true)
  const again = confirmSubmission(ctx, walkToReview(ctx, 'ADA@example.test'))
  expect(again.ok).toBe(false)
  expect(ctx.store.submissions()).toHaveLength(1)
  expect(ctx.store.events().at(-1)?.type).toBe('duplicate-rejected')
  expect(confirmSubmission(ctx, walkToReview(ctx, 'grace@example.test')).ok).toBe(true)
})

test('an idle session past the flow timeout expires and records expired', () => {
  const ctx = context()
  const state = walkToReview(ctx)
  const late = { ...ctx, now: T0 + (flow.sessionTimeoutMinutes! * MS_PER_MINUTE) + 1 }
  const result = confirmSubmission(late, state)
  expect(result.ok).toBe(false)
  expect(result.state.status).toBe('expired')
  expect(ctx.store.events().at(-1)).toMatchObject({ type: 'expired', stepId: 'review' })
  expect(ctx.store.submissions()).toEqual([])
  expect(submitStep(late, result.state, 'review', {}).ok).toBe(false)
})

test('activity just inside the timeout keeps the session alive', () => {
  const ctx = context()
  const state = walkToReview(ctx)
  const result = confirmSubmission({ ...ctx, now: T0 + flow.sessionTimeoutMinutes! * MS_PER_MINUTE }, state)
  expect(result.ok).toBe(true)
})

test('abandoning records abandoned and ends the application', () => {
  const ctx = context()
  const state = abandonApplication(ctx, start(ctx))
  expect(state.status).toBe('abandoned')
  expect(ctx.store.events().at(-1)?.type).toBe('abandoned')
  expect(submitStep(ctx, state, 'resume', { values: { cv: 'cv.pdf' } }).ok).toBe(false)
})

test('the JSON-file store persists submissions, events and accounts across instances', () => {
  const dir = mkdtempSync(join(tmpdir(), 'test-sites-'))
  try {
    const path = join(dir, 'store.json')
    const ctx = context(createJsonFileStore(path))
    confirmSubmission(ctx, walkToReview(ctx))
    const reopened = createJsonFileStore(path)
    expect(reopened.submissions()).toHaveLength(1)
    expect(reopened.events()).toEqual(ctx.store.events())
    expect(reopened.accounts()).toEqual([])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

const posting = (id: string, apply: Posting['apply']): Posting => ({
  id, title: 'Engineer', company: 'Acme', location: 'Remote', remote: true, employmentType: 'full-time', level: 'mid',
  postedDaysAgo: 1, description: '', tags: [], apply,
})

const postingsById: Record<string, Posting> = {
  p1: posting('p1', { mode: 'flow', flowId: 'standard' }),
  p2: posting('p2', { mode: 'external', siteId: 'acme-ats' }),
  p3: posting('p3', { mode: 'one-click', flowId: 'missing' }),
  p4: posting('p4', { mode: 'external', siteId: 'nowhere' }),
  p5: posting('p5', { mode: 'external', siteId: 'other-board' }),
}

const siteKinds = { 'acme-board': 'board', 'acme-ats': 'ats', 'other-board': 'board' } as const

const boardSite: SiteConfig = {
  id: 'acme-board', name: 'Acme Board', kind: 'board', tagline: 'Jobs', mimics: 'general job board',
  board: { layout: 'search', signIn: 'none', popups: [], filters: ['keyword'] },
  flows: [flow], postings: ['p1', 'p2'],
}

test('validateSite accepts a consistent config', () => {
  expect(validateSite(boardSite, postingsById, siteKinds)).toEqual({ ok: true, site: boardSite })
})

function errorsOf(config: unknown): string[] {
  const result = validateSite(config, postingsById, siteKinds)
  return result.ok ? [] : result.errors
}

test('validateSite rejects dangling flow and external site references', () => {
  expect(errorsOf({ ...boardSite, postings: ['p3'] }).join('\n')).toContain('flow missing')
  expect(errorsOf({ ...boardSite, postings: ['p4'] }).join('\n')).toContain('unknown site nowhere')
  expect(errorsOf({ ...boardSite, postings: ['p5'] }).join('\n')).toContain('not an ATS')
  expect(errorsOf({ ...boardSite, postings: ['p9'] }).join('\n')).toContain('p9 does not exist')
})

test('validateSite rejects duplicate step, field and flow ids', () => {
  const dupStep: FlowSpec = { id: 'f', steps: [flow.steps[2]!, flow.steps[2]!, flow.steps[4]!] }
  expect(errorsOf({ ...boardSite, flows: [flow, dupStep] }).join('\n')).toContain('duplicate step id robot')
  const dupField: FlowSpec = { id: 'f', steps: [flow.steps[0]!, { ...flow.steps[0]!, id: 'again' }, flow.steps[4]!] }
  expect(errorsOf({ ...boardSite, flows: [flow, dupField] }).join('\n')).toContain('duplicate field id cv')
  expect(errorsOf({ ...boardSite, flows: [flow, flow] }).join('\n')).toContain('duplicate flow id standard')
})

test('validateSite rejects a flow that does not end in review', () => {
  const noReview: FlowSpec = { id: 'f', steps: [flow.steps[0]!] }
  const reviewFirst: FlowSpec = { id: 'g', steps: [flow.steps[4]!, flow.steps[0]!] }
  expect(errorsOf({ ...boardSite, flows: [flow, noReview] }).join('\n')).toContain('flow f: must end with exactly one review step')
  expect(errorsOf({ ...boardSite, flows: [flow, reviewFirst] }).join('\n')).toContain('flow g: must end with exactly one review step')
})

test('validateSite rejects unknown gate kinds, gate steps without a gate, and board/ATS mismatches', () => {
  const badGate = { id: 'f', steps: [{ id: 'g', title: 'G', kind: 'gate', gate: 'captcha' }, flow.steps[4]] }
  expect(errorsOf({ ...boardSite, flows: [flow, badGate] }).length).toBeGreaterThan(0)
  const noGate: FlowSpec = { id: 'f', steps: [{ id: 'g', title: 'G', kind: 'gate' }, flow.steps[4]!] }
  expect(errorsOf({ ...boardSite, flows: [flow, noGate] }).join('\n')).toContain('names no gate kind')
  expect(errorsOf({ ...boardSite, kind: 'ats' }).join('\n')).toContain('must not have a board')
  expect(errorsOf({ ...boardSite, board: undefined }).join('\n')).toContain('needs a board')
})
