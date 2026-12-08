import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Json, type Sandbox, migratedDb, sandbox } from './helpers'
import { URL_OR_PDF_REQUIRED } from '../src/dashboard/api'
import { revealCommand } from '../src/dashboard/reveal'
import { type Dashboard, startDashboard } from '../src/dashboard/server'
import { JOB_DESCRIPTION_MAX_BYTES } from '../src/engine/applications/documents'
import type { Db } from '../src/engine/db/client'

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

test('POST /api/applications refuses with 400 a missing company or title', async () => {
  expect((await create({ company: ' ', url: 'https://jobs.example.com/4' })).res.status).toBe(400)
  expect((await post('/api/applications', { company: 'Acme', url: 'https://jobs.example.com/4' })).res.status).toBe(400)
  expect(applicationCount()).toBe(0)
})

test('POST /api/applications refuses a URL that already has a live application with 409 and its id', async () => {
  const first = (await create({ url: 'https://jobs.example.com/5' })).body
  const { res, body } = await create({ url: 'https://jobs.example.com/5', pdf: pdf() })
  expect(res.status).toBe(409)
  expect(body.existing_application_id).toBe(first.id)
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

test('revealCommand selects the file on macOS and Windows and opens its folder on Linux', () => {
  const path = join(box.workspace, 'applications', 'acme-1', 'job-description.pdf')
  expect(revealCommand(path, 'darwin')).toEqual(['open', '-R', path])
  expect(revealCommand(path, 'win32')).toEqual(['explorer', `/select,${path}`])
  expect(revealCommand(path, 'linux')).toEqual(['xdg-open', join(box.workspace, 'applications', 'acme-1')])
})
