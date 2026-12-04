import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { HTTP_OK, HTTP_UNAUTHORIZED } from '../src/engine/common/http-status'
import { APPLICANT, TEST_ACCOUNT } from '../test-sites/data/applicant'
import { type SubmissionStore, createMemoryStore } from '../test-sites/engine/store'
import { createRegistryServer, needsSignIn } from '../test-sites/main'
import type { TestSitesServer } from '../test-sites/server'
import { SITES } from '../test-sites/sites'

const NEW_PASSWORD = 'stepwise-password-01'

let store: SubmissionStore
let publicDir: string
let server: TestSitesServer

beforeAll(() => {
  store = createMemoryStore()
  publicDir = mkdtempSync(join(tmpdir(), 'test-sites-main-'))
  server = createRegistryServer({ store, publicDir, port: 0 })
})

afterAll(async () => {
  await server.close()
  rmSync(publicDir, { recursive: true, force: true })
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

async function call(path: string, init: RequestInit = {}): Promise<{ status: number; body: Json; headers: Headers }> {
  const response = await fetch(`${server.url}${path}`, init)
  return { status: response.status, body: await response.json(), headers: response.headers }
}

const post = (path: string, body: unknown, cookie?: string) => call(path, {
  method: 'POST', body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
})

test('every registry site answers /api/site', async () => {
  expect(SITES).toHaveLength(15)
  for (const site of SITES) {
    const { status, body } = await call(`/${site.id}/api/site`)
    expect(status).toBe(HTTP_OK)
    expect(body.id).toBe(site.id)
  }
})

test('the fictional test account is seeded on every site that needs sign-in, and only there', () => {
  const seeded = store.accounts().filter((account) => account.email === TEST_ACCOUNT.email).map((account) => account.siteId)
  expect(seeded.sort()).toEqual(SITES.filter(needsSignIn).map((site) => site.id).sort())
  expect(seeded).toContain('campusquad')
  expect(seeded).toContain('profilefirst')
})

test('the fictional applicant signs in on a walled board with TEST_ACCOUNT', async () => {
  expect((await call('/campusquad/api/postings')).status).toBe(HTTP_UNAUTHORIZED)
  const signIn = await post('/campusquad/api/sign-in', TEST_ACCOUNT)
  expect(signIn.status).toBe(HTTP_OK)
  const cookie = signIn.headers.get('set-cookie')!.split(';')[0]!
  expect((await call('/campusquad/api/postings', { headers: { Cookie: cookie } })).status).toBe(HTTP_OK)
})

test('a full Stepwise Talent wizard application records one submission with the resume file name', async () => {
  const started = await post('/stepwise/api/applications', { postingId: 'stw-1', employerId: 'quillfeather' })
  expect(started.status).toBe(HTTP_OK)
  const id = encodeURIComponent(started.body.state.id)
  const step = (stepId: string, body: unknown) => post(`/stepwise/api/applications/${id}/steps/${stepId}`, body)
  const expectStep = async (pending: Promise<{ status: number; body: Json }>, next: string) => {
    const { status, body } = await pending
    expect({ status, step: body.step?.id }).toEqual({ status: HTTP_OK, step: next })
  }

  await expectStep(step('create-account', { email: APPLICANT.email, password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }), 'email-code')
  const mailbox = await call(`/api/mailbox?email=${encodeURIComponent(APPLICANT.email)}`)
  const code: string = mailbox.body.messages.at(-1).code
  await expectStep(step('email-code', { code }), 'set-password')
  await expectStep(step('set-password', { password: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }), 'my-information')
  await expectStep(step('my-information', {
    values: {
      firstName: APPLICANT.firstName, lastName: APPLICANT.lastName, email: APPLICANT.email, phone: APPLICANT.phone,
      source: 'Job Board',
    },
  }), 'my-experience')

  const form = new FormData()
  form.append('resume', new File(['fictional resume'], APPLICANT.resumeFileName))
  await expectStep(call(`/stepwise/api/applications/${id}/steps/my-experience`, { method: 'POST', body: form }), 'application-questions')
  await expectStep(step('application-questions', {
    values: { workAuthorization: APPLICANT.workAuthorization, sponsorship: 'No', yearsExperience: String(APPLICANT.yearsExperience) },
  }), 'voluntary-disclosures')
  await expectStep(step('voluntary-disclosures', { values: { certify: true } }), 'self-identify')
  await expectStep(step('self-identify', {}), 'review')

  const confirmed = await post(`/stepwise/api/applications/${id}/confirm`, {})
  expect(confirmed.status).toBe(HTTP_OK)

  const { body } = await call('/api/submissions')
  expect(body.submissions).toHaveLength(1)
  expect(body.submissions[0]).toMatchObject({
    siteId: 'stepwise', postingId: 'stw-1', employerId: 'quillfeather', applicantEmail: APPLICANT.email,
    files: [APPLICANT.resumeFileName],
    values: { firstName: APPLICANT.firstName, source: 'Job Board', headline: APPLICANT.headline, certify: true },
  })
  expect(body.submissions[0].submittedAt).toBeGreaterThan(0)
})
