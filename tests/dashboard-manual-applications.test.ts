import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Json, type Sandbox, migratedDb, sandbox } from './helpers'
import { URL_OR_PDF_REQUIRED } from '../src/dashboard/api'
import { revealCommand } from '../src/dashboard/reveal'
import { type Dashboard, startDashboard } from '../src/dashboard/server'
import { JOB_DESCRIPTION_MAX_BYTES } from '../src/engine/applications/documents'
import type { Db } from '../src/engine/db/client'
import { setStatus } from '../src/engine/db/applications'
import { ApiError as WebApiError } from '../web/src/lib/api'
import { jobDescriptionOf, jobDescriptionPath, revealJobDescriptionPath } from '../web/src/lib/documents'
import { safeUrl } from '../web/src/lib/format'
import {
  ADDED_MESSAGE, JOB_DESCRIPTION_MAX_BYTES as WEB_PDF_MAX_BYTES, JOB_SOURCE_LABELS, type ManualApplicationDraft, PDF_NEEDED, URL_NEEDED, draftProblem,
  emptyDraft, existingApplicationId, manualApplicationBody, pdfProblem, withSource,
} from '../web/src/lib/manual-application'
import { groupTimeline, timelineLabel } from '../web/src/lib/status-entries'
import type { ApplicationDocument, ApplicationEvent } from '../web/src/lib/types'

let box: Sandbox
let db: Db
let dash: Dashboard
let launched: string[][]

const PDF = Buffer.from('%PDF-1.4\n% placeholder job description\n')

beforeEach(async () => {
  box = sandbox()
  db = migratedDb(box.home)
  launched = []
  dash = await startDashboard({
    home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined,
    exec: (argv) => launched.push(argv), platform: 'darwin',
  })
})

afterEach(async () => {
  await dash.close()
  db.close()
  box.cleanup()
})

const post = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`${dash.url}${path}`, {
    method: 'POST',
    headers: { 'X-JobDuck-Dashboard': '1', 'Content-Type': 'application/json', Origin: dash.url, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { res, body: await res.json() as Json }
}

const get = async (path: string) => {
  const res = await fetch(`${dash.url}${path}`)
  return { res, body: await res.json() as Json }
}

const pdf = (bytes: Buffer = PDF, name = 'Acme role.pdf') => ({ name, base64: bytes.toString('base64') })

const create = (fields: Record<string, unknown>) => post('/api/applications', { company: 'Acme', title: 'AI Engineer', ...fields })

const applicationCount = () => (db.prepare('SELECT COUNT(*) AS n FROM applications').get() as { n: number }).n

test('POST /api/applications creates an applied application from a URL, dated today by default', async () => {
  const { res, body } = await create({ url: 'https://jobs.example.com/1', note: 'Referred by a friend' })
  expect(res.status).toBe(200)
  expect(typeof body.id).toBe('number')
  const detail = (await get(`/api/applications/${body.id}`)).body
  expect(detail.application).toMatchObject({
    company: 'Acme', title: 'AI Engineer', url: 'https://jobs.example.com/1', status: 'applied', note: 'Referred by a friend', documents: [],
  })
  expect(detail.application.applied_at.slice(0, 10)).toBe(new Date().toISOString().slice(0, 10))
})

test('an add as Applied records one dashboard event, shown in the timeline as Created as applied', async () => {
  const { body } = await create({ url: 'https://jobs.example.com/single', applied_at: '2026-11-02' })
  const events = (await get(`/api/applications/${body.id}`)).body.events as ApplicationEvent[]
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({ from_status: null, to_status: 'applied', source: 'dashboard', occurred_at: '2026-11-02' })
  expect(groupTimeline(events)).toEqual(events)
  expect(timelineLabel(events[0]!)).toBe('Created as applied')
})

test('the add confirmation tells the user the agent reads the posting at its next session', () => {
  expect(ADDED_MESSAGE).toBe('Added. Your agent reads it at its next session.')
})

test('POST /api/applications keeps a chosen date and a saved status', async () => {
  const applied = (await create({ url: 'https://jobs.example.com/2', applied_at: '2026-11-02' })).body
  expect((await get(`/api/applications/${applied.id}`)).body.application.applied_at).toStartWith('2026-11-02')
  const saved = (await create({ url: 'https://jobs.example.com/3', status: 'saved' })).body
  expect((await get(`/api/applications/${saved.id}`)).body.application).toMatchObject({ status: 'saved', applied_at: null })
})

test('POST /api/applications with only a PDF saves a URL-less posting and the file in its application folder', async () => {
  const { res, body } = await create({ pdf: pdf() })
  expect(res.status).toBe(200)
  const path = join(box.workspace, 'applications', `acme-${body.id}`, 'job-description.pdf')
  expect(existsSync(path)).toBe(true)
  expect(body.application).toMatchObject({ url: null })
  expect(body.application.documents).toEqual([{
    kind: 'job_description', path: `applications/acme-${body.id}/job-description.pdf`, absolute_path: path, exists: true,
    original_name: 'Acme role.pdf',
  }])
  const list = (await get('/api/applications')).body as Json[]
  expect(list.find((row) => row.id === body.id)?.documents[0]).toMatchObject({ kind: 'job_description', exists: true })
})

test('POST /api/applications refuses with 400 when neither a URL nor a PDF is given', async () => {
  for (const fields of [{}, { url: '   ' }, { url: null, pdf: null }]) {
    const { res, body } = await create(fields)
    expect(res.status).toBe(400)
    expect(body.error).toBe(URL_OR_PDF_REQUIRED)
  }
  expect(applicationCount()).toBe(0)
})

test('POST /api/applications refuses with 400 a file that is not a PDF and leaves nothing behind', async () => {
  const notPdf = await create({ pdf: pdf(Buffer.from('plain text, not a PDF')) })
  expect(notPdf.res.status).toBe(400)
  expect(notPdf.body.error).toContain('PDF')
  const wrongName = await create({ pdf: pdf(PDF, 'role.docx') })
  expect(wrongName.res.status).toBe(400)
  expect(wrongName.body.error).toContain('.pdf')
  expect(applicationCount()).toBe(0)
  expect(existsSync(join(box.workspace, 'applications')) ? readdirSync(join(box.workspace, 'applications')) : []).toEqual([])
})

test('POST /api/applications creates an application from only a URL, with no company or title, left empty for the agent', async () => {
  const { res, body } = await post('/api/applications', { url: 'https://boards.example.com/acme/jobs/4' })
  expect(res.status).toBe(200)
  const detail = (await get(`/api/applications/${body.id}`)).body
  expect(detail.application).toMatchObject({ company: '', title: '', url: 'https://boards.example.com/acme/jobs/4', documents: [] })
  expect(db.prepare('SELECT company, title, resolved_at FROM postings').get()).toEqual({ company: '', title: '', resolved_at: null })
})

test('POST /api/applications with only a PDF and no company puts it in applications/application-<id>/', async () => {
  const { res, body } = await post('/api/applications', { pdf: pdf() })
  expect(res.status).toBe(200)
  const folder = `application-${body.id}`
  expect(readdirSync(join(box.workspace, 'applications'))).toEqual([folder])
  expect(body.application.documents[0].path).toBe(`applications/${folder}/job-description.pdf`)
  expect(existsSync(join(box.workspace, 'applications', folder, 'job-description.pdf'))).toBe(true)
})

test('POST /api/applications with no company or title still refuses a body with neither URL nor PDF', async () => {
  const { res, body } = await post('/api/applications', { status: 'saved' })
  expect(res.status).toBe(400)
  expect(body.error).toContain(URL_OR_PDF_REQUIRED)
  expect(applicationCount()).toBe(0)
})

test('POST /api/applications refuses a URL that already has a live application with 409 and its id', async () => {
  const first = (await create({ url: 'https://jobs.example.com/5' })).body
  const { res, body } = await create({ url: 'https://jobs.example.com/5', pdf: pdf() })
  expect(res.status).toBe(409)
  expect(body.existing_application_id).toBe(first.id)
  expect(applicationCount()).toBe(1)
})

test('POST /api/applications reopens a URL whose application closed past the reapply window, answering reopened', async () => {
  const first = (await create({ url: 'https://jobs.example.com/7' })).body
  expect(first).toMatchObject({ created: true, reopened: false })
  setStatus(db, first.id as number, 'deny_by_employer', { occurredAt: '2020-01-01' })
  const { res, body } = await create({ url: 'https://jobs.example.com/7', status: 'saved' })
  expect(res.status).toBe(200)
  expect(body).toMatchObject({ id: first.id, created: false, reopened: true, application: { id: first.id, status: 'saved' } })
  expect(applicationCount()).toBe(1)
})

test('POST /api/applications leaves no application behind when the PDF cannot be written', async () => {
  writeFileSync(join(box.workspace, 'applications'), 'a file where the folder should be')
  const { res } = await create({ url: 'https://jobs.example.com/6', pdf: pdf() })
  expect(res.status).toBeGreaterThanOrEqual(400)
  expect(applicationCount()).toBe(0)
  expect(db.prepare('SELECT COUNT(*) AS n FROM application_documents').get()).toEqual({ n: 0 })
})

test('POST /api/applications accepts a PDF at the size limit and refuses one over it', async () => {
  const atLimit = Buffer.alloc(JOB_DESCRIPTION_MAX_BYTES, 0x20)
  PDF.copy(atLimit)
  expect((await create({ pdf: pdf(atLimit) })).res.status).toBe(200)
  const over = Buffer.alloc(JOB_DESCRIPTION_MAX_BYTES + 1, 0x20)
  PDF.copy(over)
  expect((await create({ company: 'Beta', pdf: pdf(over) })).res.status).toBe(400)
  expect(applicationCount()).toBe(1)
})

test('POST /api/applications keeps the dashboard header guard', async () => {
  const res = await fetch(`${dash.url}/api/applications`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ company: 'Acme', title: 'AI Engineer', url: 'https://jobs.example.com/7' }),
  })
  expect(res.status).toBe(403)
  expect(applicationCount()).toBe(0)
})

const withPdf = async () => (await create({ pdf: pdf() })).body.id as number
const documentPath = (id: number) => `/api/applications/${id}/documents/job_description`
const setStoredPath = (id: number, path: string) =>
  db.prepare('UPDATE application_documents SET path = ? WHERE application_id = ?').run(path, id)

test('GET .../documents/job_description serves the PDF inline', async () => {
  const id = await withPdf()
  const res = await fetch(`${dash.url}${documentPath(id)}`)
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe('application/pdf')
  expect(res.headers.get('content-disposition')).toStartWith('inline')
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expect(Buffer.from(await res.arrayBuffer())).toEqual(PDF)
})

test('GET .../documents/job_description answers 404 for no document, a missing file or a path outside applications/', async () => {
  const noDocument = (await create({ url: 'https://jobs.example.com/8' })).body.id as number
  expect((await get(documentPath(noDocument))).res.status).toBe(404)

  const missing = await withPdf()
  rmSync(join(box.workspace, 'applications', `acme-${missing}`, 'job-description.pdf'))
  const gone = await get(documentPath(missing))
  expect(gone.res.status).toBe(404)
  expect(gone.body.error).toContain('missing')

  const outside = await withPdf()
  writeFileSync(join(box.workspace, 'notes.pdf'), PDF)
  setStoredPath(outside, 'applications/../notes.pdf')
  expect((await get(documentPath(outside))).res.status).toBe(404)
  const list = (await get('/api/applications')).body as Json[]
  expect(list.find((row) => row.id === outside)?.documents[0]).toMatchObject({ absolute_path: null, exists: false })
})

test('GET .../documents/job_description refuses a file linked from outside applications/', async () => {
  const id = await withPdf()
  const secret = join(box.root, 'secret.pdf')
  writeFileSync(secret, PDF)
  const linked = join(box.workspace, 'applications', `acme-${id}`, 'job-description.pdf')
  rmSync(linked)
  symlinkSync(secret, linked)
  expect((await get(documentPath(id))).res.status).toBe(404)
})

test('POST .../reveal opens the file manager at the file through the injected exec', async () => {
  const id = await withPdf()
  const { res, body } = await post(`${documentPath(id)}/reveal`)
  expect(res.status).toBe(200)
  const path = join(box.workspace, 'applications', `acme-${id}`, 'job-description.pdf')
  expect(body.path).toBe(path)
  expect(launched).toEqual([['open', '-R', path]])
})

test('POST .../reveal answers 404 for a missing file or a path outside applications/, and runs nothing', async () => {
  const missing = await withPdf()
  rmSync(join(box.workspace, 'applications', `acme-${missing}`, 'job-description.pdf'))
  expect((await post(`${documentPath(missing)}/reveal`)).res.status).toBe(404)
  const outside = await withPdf()
  mkdirSync(join(box.workspace, 'cv'))
  writeFileSync(join(box.workspace, 'cv', 'resume.pdf'), PDF)
  setStoredPath(outside, 'cv/resume.pdf')
  expect((await post(`${documentPath(outside)}/reveal`)).res.status).toBe(404)
  setStoredPath(outside, '/etc/hosts')
  expect((await post(`${documentPath(outside)}/reveal`)).res.status).toBe(404)
  expect(launched).toEqual([])
})

describe('the Add Application form', () => {
  const draft = (patch: Partial<ManualApplicationDraft> = {}) =>
    ({ ...emptyDraft('2026-12-08'), url: 'https://jobs.example.com/1', ...patch })
  const pdfDraft = (patch: Partial<ManualApplicationDraft> = {}) => ({ ...emptyDraft('2026-12-08'), source: 'pdf' as const, ...patch })
  const file = (name = 'role.pdf', size = PDF.byteLength) => ({ name, size })

  test('starts on Job URL, as Applied today, with no company or title, and its PDF limit is the server limit', () => {
    expect(emptyDraft('2026-12-08')).toEqual({ source: 'url', url: '', status: 'applied', appliedAt: '2026-12-08', note: '' })
    expect(JOB_SOURCE_LABELS).toEqual({ url: 'Job URL', pdf: 'Job Description PDF' })
    expect(WEB_PDF_MAX_BYTES).toBe(JOB_DESCRIPTION_MAX_BYTES)
  })

  test('needs the URL on Job URL and the PDF on Job Description PDF, ignoring the other', () => {
    expect(draftProblem(draft({ url: ' ' }), file())).toBe(URL_NEEDED)
    expect(draftProblem(draft(), null)).toBeNull()
    expect(draftProblem(draft({ url: 'jobs.example.com' }), null)).toContain('http')
    expect(draftProblem(pdfDraft(), null)).toBe(PDF_NEEDED)
    expect(draftProblem(pdfDraft({ url: 'https://jobs.example.com/1' }), null)).toBe(PDF_NEEDED)
    expect(draftProblem(pdfDraft(), file())).toBeNull()
  })

  test('switching the toggle clears the URL left behind', () => {
    const switched = withSource(draft({ note: 'Referral' }), 'pdf')
    expect(switched).toMatchObject({ source: 'pdf', url: '', note: 'Referral' })
    expect(withSource(switched, 'url')).toMatchObject({ source: 'url', url: '' })
  })

  test('needs a date only when the status is Applied', () => {
    expect(draftProblem(draft({ appliedAt: '' }), null)).toBe('Pick the date you applied.')
    expect(draftProblem(draft({ status: 'saved', appliedAt: '' }), null)).toBeNull()
  })

  test('refuses a file that is not a .pdf or is over the limit', () => {
    expect(pdfProblem(file('role.docx'))).toContain('.pdf')
    expect(pdfProblem(file('ROLE.PDF', WEB_PDF_MAX_BYTES))).toBeNull()
    expect(pdfProblem(file('role.pdf', WEB_PDF_MAX_BYTES + 1))).toContain('5 MB')
    expect(draftProblem(pdfDraft(), file('role.pdf', WEB_PDF_MAX_BYTES + 1))).toContain('5 MB')
  })

  test('sends only the chosen input, no company or title, the date only for Applied, and How You Applied as the note', () => {
    expect(manualApplicationBody(draft({ url: ' https://jobs.example.com/1 ', note: ' Referral ' }), pdf())).toEqual({
      status: 'applied', url: 'https://jobs.example.com/1', applied_at: '2026-12-08', note: 'Referral',
    })
    expect(manualApplicationBody(pdfDraft({ status: 'saved', url: 'https://jobs.example.com/1' }), pdf())).toEqual({ status: 'saved', pdf: pdf() })
  })

  test('sends a body the server accepts from either input', async () => {
    expect((await post('/api/applications', manualApplicationBody(draft(), null))).res.status).toBe(200)
    expect((await post('/api/applications', manualApplicationBody(pdfDraft(), pdf()))).res.status).toBe(200)
  })

  test('reads the existing application id from a 409 only', () => {
    expect(existingApplicationId(new WebApiError(409, 'duplicate', { existing_application_id: 7 }))).toBe(7)
    expect(existingApplicationId(new WebApiError(400, 'bad', { existing_application_id: 7 }))).toBeNull()
    expect(existingApplicationId(new Error('network'))).toBeNull()
  })
})

describe('documents and URL-less postings in the UI', () => {
  test('a null URL is never linkable', () => {
    expect(safeUrl(null)).toBe(false)
    expect(safeUrl('https://jobs.example.com/1')).toBe(true)
  })

  test('jobDescriptionOf finds the job description, and the paths name the routes', async () => {
    const id = await withPdf()
    const row = ((await get('/api/applications')).body as { documents: ApplicationDocument[] }[])[0]!
    expect(jobDescriptionOf(row)).toMatchObject({ kind: 'job_description', exists: true })
    expect(jobDescriptionOf({ documents: [] })).toBeNull()
    expect((await fetch(`${dash.url}${jobDescriptionPath(id)}`)).status).toBe(200)
    expect((await post(revealJobDescriptionPath(id))).res.status).toBe(200)
  })
})

test('revealCommand selects the file on macOS and Windows and opens its folder on Linux', () => {
  const path = join(box.workspace, 'applications', 'acme-1', 'job-description.pdf')
  expect(revealCommand(path, 'darwin')).toEqual(['open', '-R', path])
  expect(revealCommand(path, 'win32')).toEqual(['explorer', `/select,${path}`])
  expect(revealCommand(path, 'linux')).toEqual(['xdg-open', join(box.workspace, 'applications', 'acme-1')])
})
