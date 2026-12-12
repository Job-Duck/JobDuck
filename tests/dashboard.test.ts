import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { dirname, join } from 'node:path'
import { type Json, type Sandbox, TEST_MAIL_ACCOUNT, migratedDb, recordReportedThreads, sandbox } from './helpers'
import { INBOX_EXTENSIONS, INBOX_MAX_FILE_BYTES, handleApi } from '../src/dashboard/api'
import { INBOX_TYPES, MAX_UPLOAD_BYTES } from '../web/src/lib/inbox'
import { matchScoreText, salaryAskedText } from '../web/src/lib/format'
import type { Db } from '../src/engine/db/client'
import { createApplication, getApplication, listEvents, updateApplicationFields } from '../src/engine/db/applications'
import { insertOutcome, listOutcomes } from '../src/engine/db/outcomes'
import { setFollowUpWait } from '../src/engine/db/follow-ups'
import { addStage } from '../src/engine/db/interviews'
import { recordMailThreads } from '../src/engine/db/mail-threads'
import { localDate } from '../src/engine/common/time'
import { getFact, saveFacts, updateFact } from '../src/engine/db/profile-facts'
import { listSkills, proposeSkills, updateSkill } from '../src/engine/db/profile-skills'
import { upsertPosting } from '../src/engine/db/postings'
import { type Dashboard, startDashboard } from '../src/dashboard/server'
import { settingsPath } from '../src/engine/common/paths'
import { createCv } from '../src/engine/db/cvs'
import { writeProfileFields } from '../src/engine/db/profile-store'
import { cvView } from '../src/engine/cv/view'
import { importsPath, markImported, sha256File } from '../src/engine/onboarding/ledger'
import {
  FACTS_HREF, PAPERS, PAPER_KEY, bulletSourceAt, contactLine, cvKindLabel, cvTitle, fileName, isPdfFile, lacksBullets, pageContentHeight,
  pageLimitOf, printTitle, readPaper, savePaper, sectionTitle, uploadedCvUrl, contactHref, contactLinkAttributes, contactParts,
} from '../web/src/lib/cvs'
import { submissionRows } from '../web/src/lib/submission'
import {
  addBullet, canEditCv, cleanDocument, cvEditsPath, moveBullet, moveItem, removeBullet, sameDocument, sectionHeading, setBullet,
} from '../web/src/lib/cv-edit'
import { VIEWS, routeFromHash } from '../web/src/lib/routing'
import { SETTINGS_GROUPS, withField } from '../web/src/lib/forms'
import { CLAUDE_GMAIL_CONNECTOR, CLAUDE_SIGN_IN_FIX } from '../src/adapters/claude-code'
import { lastMailSort, startMailSort } from '../src/engine/db/mail-sorts'
import { MAIL_SORT_STOP_GRACE_MS } from '../src/dashboard/mail-sort'
import { RESULT_MARKER } from '../src/engine/mail/sort-mail'
import { MAIL_ACCOUNT_NOT_SET_ERROR, SORT_MAIL_STOPPED_ERROR, TRACK_MODULE_OFF_ERROR } from '../src/engine/mail/run-sort-mail'
import type { HostRunner } from '../src/engine/schedule/system'

let box: Sandbox
let db: Db
let dash: Dashboard
let ids: { acme: number; beta: number; gamma: number; delta: number }

beforeEach(async () => {
  box = sandbox()
  db = migratedDb(box.home)
  const make = (n: number, company: string, title: string, location: string, status: 'saved' | 'applied' | 'pending' | 'interviewing') => {
    const posting = upsertPosting(db, { source: 'manual', url: `https://jobs.example.com/${n}`, title, company, location })
    const pendingReason = status === 'pending' ? 'Enter the emailed code on the form.' : undefined
    return createApplication(db, { postingId: posting.id, status, pendingReason }).id
  }
  ids = {
    acme: make(1, 'Acme', 'AI Engineer', 'Remote', 'applied'),
    beta: make(2, 'Beta Labs', 'ML Engineer', 'New York', 'pending'),
    gamma: make(3, 'Gamma', 'Data Scientist', 'Remote', 'interviewing'),
    delta: make(4, 'Delta', 'Platform Engineer', 'Springfield', 'saved'),
  }
  dash = await startDashboard({ home: box.home, port: 0, open: false, out: () => undefined })
})

afterEach(async () => {
  await dash.close()
  db.close()
  box.cleanup()
})

const get = async (path: string) => {
  const res = await fetch(`${dash.url}${path}`)
  return { res, body: await res.json() as Json }
}

const mutate = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`${dash.url}${path}`, {
    method,
    headers: { 'X-JobDuck-Dashboard': '1', 'Content-Type': 'application/json', Origin: dash.url, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { res, body: await res.json() as Json }
}

test('binds to loopback only', () => {
  expect(dash.host).toBe('127.0.0.1')
  expect(dash.url).toBe(`http://127.0.0.1:${dash.port}`)
  expect(dash.port).toBeGreaterThan(0)
})

test('GET / serves the page with security headers', async () => {
  const res = await fetch(`${dash.url}/`)
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toContain('text/html')
  expect(res.headers.get('content-security-policy')).toBe("default-src 'self'")
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expect(res.headers.get('referrer-policy')).toBe('no-referrer')
  const html = await res.text()
  expect(html).toMatch(/<script type="module"[^>]* src="\/app\.js"/)
  expect(html).toMatch(/<link rel="stylesheet"[^>]* href="\/style\.css"/)
  expect(html).not.toMatch(/<script(?![^>]*\ssrc=)[^>]*>|<style|https?:\/\//)
  for (const asset of ['/app.js', '/style.css']) expect((await fetch(`${dash.url}${asset}`)).status).toBe(200)
  const css = await (await fetch(`${dash.url}/style.css`)).text()
  const fonts = [...css.matchAll(/url\((\/[^)]+\.woff2)\)/g)].map((match) => match[1]!)
  expect(fonts.length).toBeGreaterThan(0)
  for (const font of fonts) {
    const fontRes = await fetch(`${dash.url}${font}`)
    expect(fontRes.status).toBe(200)
    expect(fontRes.headers.get('content-type')).toBe('font/woff2')
    expect(new TextDecoder().decode((await fontRes.arrayBuffer()).slice(0, 4))).toBe('wOF2')
  }
  expect((await fetch(`${dash.url}/missing`)).status).toBe(404)
})

test('the brand icons and manifest are served and linked from the page', async () => {
  const html = await (await fetch(`${dash.url}/`)).text()
  expect(html).toContain('<link rel="icon" href="/favicon.ico"')
  expect(html).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml"')
  expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png"')
  expect(html).toContain('<link rel="manifest" href="/site.webmanifest"')
  expect(html).toContain('<meta name="theme-color" content="#C98F00"')
  const brand: Record<string, string> = {
    '/favicon.ico': 'image/x-icon',
    '/favicon.svg': 'image/svg+xml',
    '/logo.svg': 'image/svg+xml',
    '/apple-touch-icon.png': 'image/png',
    '/icon-192.png': 'image/png',
    '/icon-512.png': 'image/png',
    '/site.webmanifest': 'application/manifest+json',
  }
  for (const [path, type] of Object.entries(brand)) {
    const res = await fetch(`${dash.url}${path}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe(type)
    expect((await res.arrayBuffer()).byteLength).toBeGreaterThan(0)
  }
  const png = new Uint8Array(await (await fetch(`${dash.url}/icon-192.png`)).arrayBuffer())
  expect([...png.slice(1, 4)].map((byte) => String.fromCharCode(byte)).join('')).toBe('PNG')
  expect(((await (await fetch(`${dash.url}/site.webmanifest`)).json()) as { icons: unknown[] }).icons).toHaveLength(2)
})

test('requests with a foreign Host header are refused', async () => {
  const res = await fetch(`${dash.url}/api/summary`, { headers: { Host: `evil.example:${dash.port}` } })
  expect(res.status).toBe(403)
})

test('summary and statuses describe the board', async () => {
  const { body: summary } = await get('/api/summary')
  expect(summary.counts).toMatchObject({ saved: 1, pending: 1, applied: 1, interviewing: 1, offered: 0 })
  expect(summary.needs_match).toBe(0)
  expect(summary.applied_today).toBe(2)
  const { body: statuses } = await get('/api/statuses')
  expect(statuses.statuses.slice(0, 3)).toEqual(['saved', 'pending', 'applied'])
  expect(statuses.statuses).toContain('deny_by_employer')
  expect(statuses.terminal).toEqual(['accepted', 'deny_by_employer', 'deny_by_candidate', 'no_response'])
})

test('summary counts applied today by applied_at, so one applied yesterday and edited today is not counted', async () => {
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  db.prepare('UPDATE applications SET applied_at = ?, updated_at = ? WHERE id = ?')
    .run(yesterday.toISOString(), new Date().toISOString(), ids.acme)
  expect((await get('/api/summary')).body.applied_today).toBe(1)
})

test('GET /api/needs-you lists kept threads until POST /api/needs-you/:thread_id/handled, which needs the dashboard header', async () => {
  const { stage } = addStage(db, ids.gamma, { kind: 'interviewing', stageType: 'technical', scheduledAt: '2026-12-16T17:00:00Z' })
  recordMailThreads(db, null, [
    { thread_id: 'abc123', latest_message_id: 'm-1', result: 'interviews', body_read: true, application_id: ids.gamma, event_id: stage.id },
    { thread_id: 'def456', latest_message_id: 'm-1', result: 'applications', body_read: true },
  ], new Date('2026-12-02T00:00:00Z'), 'you@example.com')
  expect((await get('/api/needs-you')).body).toEqual({
    threads: [{
      thread_id: 'abc123', kind: 'interviews', label: 'Job Duck/Interviews', account: 'you@example.com',
      checked_at: '2026-12-02T00:00:00.000Z', company: 'Gamma',
      application: { id: ids.gamma, company: 'Gamma', title: 'Data Scientist' },
      round: { id: stage.id, stage_type: 'technical', scheduled_at: '2026-12-16T17:00:00Z' },
    }],
  })
  expect((await mutate('POST', '/api/needs-you/abc123/handled', {}, { 'X-JobDuck-Dashboard': '0' })).res.status).toBe(403)
  expect((await mutate('POST', '/api/needs-you/def456/handled', {})).res.status).toBe(404)
  const handled = await mutate('POST', '/api/needs-you/abc123/handled', {})
  expect(handled.res.status).toBe(200)
  expect(handled.body).toEqual({ threads: [] })
  expect((await get('/api/needs-you')).body).toEqual({ threads: [] })
})

test('GET /api/interviews/upcoming lists the open applications\' rounds from today on, soonest first', async () => {
  const now = new Date()
  const day = (offset: number) => localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset))
  const later = addStage(db, ids.gamma, { kind: 'interviewing', stageType: 'onsite', scheduledAt: day(5) }).stage
  const today = addStage(db, ids.acme, { kind: 'interviewing', stageType: 'phone_screen', scheduledAt: day(0) }).stage
  addStage(db, ids.acme, { kind: 'interviewing', stageType: 'technical', scheduledAt: day(15) })
  const { res, body } = await get('/api/interviews/upcoming')
  expect(res.status).toBe(200)
  expect(body).toEqual({
    interviews: [
      { id: today.id, application: { id: ids.acme, company: 'Acme', title: 'AI Engineer' }, stage_type: 'phone_screen', scheduled_at: day(0), when: 'today' },
      { id: later.id, application: { id: ids.gamma, company: 'Gamma', title: 'Data Scientist' }, stage_type: 'onsite', scheduled_at: day(5), when: 'later' },
    ],
  })
})

test('GET /api/follow-ups lists due thank-yous and follow-ups with the wait, read-only without the header', async () => {
  expect((await get('/api/follow-ups')).body).toEqual({ wait_business_days: 3, items: [] })
  const anHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { stage } = addStage(db, ids.acme, { kind: 'interviewing', stageType: 'phone_screen', scheduledAt: anHourAgo })
  setFollowUpWait(db, 4)
  const { res, body } = await get('/api/follow-ups')
  expect(res.status).toBe(200)
  expect(body).toEqual({
    wait_business_days: 4,
    items: [{
      kind: 'thank_you', application_id: ids.acme, round_id: stage.id, company: 'Acme', title: 'AI Engineer',
      stage_type: 'phone_screen', round_at: anHourAgo, due_at: new Date(Date.parse(anHourAgo) + 24 * 60 * 60 * 1000).toISOString(),
      follow_ups_sent: 0, suggest_ghosted: false,
    }],
  })
  expect((await mutate('POST', '/api/follow-ups', {})).res.status).toBe(405)
})

test('GET /api/applications filters by status and q', async () => {
  expect((await get('/api/applications')).body).toHaveLength(4)
  expect((await get('/api/applications?status=saved')).body.map((row: Json) => row.id)).toEqual([ids.delta])
  expect((await get('/api/applications?status=pending')).body.map((row: Json) => row.id)).toEqual([ids.beta])
  const applied = (await get('/api/applications?status=applied')).body
  expect(applied.map((row: Json) => row.id)).toEqual([ids.acme])
  expect(applied[0]).toMatchObject({ company: 'Acme', title: 'AI Engineer', location: 'Remote' })
  const remote = (await get('/api/applications?q=REMOTE')).body
  expect(remote.map((row: Json) => row.id).sort()).toEqual([ids.acme, ids.gamma].sort())
  expect((await get('/api/applications?q=beta')).body.map((row: Json) => row.id)).toEqual([ids.beta])
  expect((await get('/api/applications?q=100%25')).body).toEqual([])
  expect((await get('/api/applications?status=withdrawn')).res.status).toBe(400)
  expect((await get('/api/applications?limit=1')).body).toHaveLength(1)
})

test('the applications list and detail return match_score and the salary asked, which the sheet shows as text', async () => {
  updateApplicationFields(db, ids.acme, { match_score: 87, salary_asked: 140000, salary_asked_currency: 'EUR' })
  const asked = { match_score: 87, salary_asked: 140000, salary_asked_currency: 'EUR' }
  const listed = (await get('/api/applications')).body
  expect(listed.find((row: Json) => row.id === ids.acme)).toMatchObject(asked)
  expect(listed.find((row: Json) => row.id === ids.beta)).toMatchObject({ match_score: null, salary_asked: null, salary_asked_currency: null })
  expect((await get(`/api/applications/${ids.acme}`)).body.application).toMatchObject(asked)

  expect(matchScoreText(87)).toBe('87%')
  expect(matchScoreText(0)).toBe('0%')
  expect(matchScoreText(null)).toBeNull()
  expect(salaryAskedText(140000, 'EUR')).toBe(`${(140000).toLocaleString()} EUR`)
  expect(salaryAskedText(0, null)).toBe('0')
  expect(salaryAskedText(null, 'EUR')).toBeNull()
})

test('GET /api/cvs lists the CVs and GET /api/cvs/:id returns what get_cv returns; the application carries its CV and submission fields', async () => {
  writeProfileFields(db, { fields: {
    name: '<your name>', email: 'you@example.com', skills: ['SQL'],
    experience: [{ title: 'Data Engineer', company: 'Acme', location: 'Remote', start: '2021', end: 'present', bullets: [] }],
  } })
  const [fact] = saveFacts(db, [{
    company: 'Acme', role: null, project: 'Pipelines', category: 'action', action: 'Built pipelines', outcome: null,
    metrics: null, basis: 'stated', sort_order: 1,
  }]).facts
  const { cv } = createCv(db, {
    kind: 'tailored', label: 'Acme AI Engineer',
    parts: [{ block: 'contact' }, { block: 'experience' }, { fact_revision_id: fact!.revision_id }, { block: 'skills' }],
  })
  updateApplicationFields(db, ids.acme, {
    cv_id: cv.id, applied_via: 'greenhouse', approval: 'confirm_each: as filled', approved_at: '2026-12-01',
    confirmation_url: 'https://jobs.example.com/thanks', confirmation_ref: 'REF-1',
  })

  const list = await get('/api/cvs')
  expect(list.res.status).toBe(200)
  expect((list.body.cvs as Json[]).find((row) => row.id === cv.id)).toMatchObject({ kind: 'tailored', label: 'Acme AI Engineer', part_count: 4 })

  const one = await get(`/api/cvs/${cv.id}`)
  expect(one.res.status).toBe(200)
  expect(one.body).toEqual({ ...JSON.parse(JSON.stringify(cvView(db, box.workspace, cv.id))), posting: null, approval_required: true })
  const resume = one.body.resume as { header: { name: string }; sections: { type: string; entries?: { bullets: string[] }[] }[] }
  expect(resume.header.name).toBe('<your name>')
  expect(resume.sections.find((section) => section.type === 'experience')!.entries![0]!.bullets).toEqual(['Built pipelines.'])
  expect((await get('/api/cvs/9999')).res.status).toBe(404)

  const submitted = {
    cv_id: cv.id, applied_via: 'greenhouse', approval: 'confirm_each: as filled', approved_at: '2026-12-01',
    confirmation_url: 'https://jobs.example.com/thanks', confirmation_ref: 'REF-1',
  }
  expect((await get(`/api/applications/${ids.acme}`)).body.application).toMatchObject(submitted)
  expect((await get('/api/applications')).body as unknown as Json[]).toContainEqual(expect.objectContaining({ id: ids.acme, ...submitted }))
})

test('GET /api/cvs lists the live Current profile first and GET /api/cvs/current returns it with each bullet\'s source', async () => {
  writeProfileFields(db, { fields: {
    name: '<your name>', email: 'you@example.com',
    experience: [
      { title: 'Data Engineer', company: 'Acme', location: '', start: '2021', end: 'present', bullets: ['Profile bullet.'] },
      { title: 'Analyst', company: 'Initech', location: '', start: '2018', end: '2021', bullets: ['Ran reports.'] },
    ],
  } })
  const [fact] = saveFacts(db, [{
    company: 'Acme', role: 'Unknown Title', project: 'Pipelines', category: 'action', action: 'Built pipelines', outcome: null,
    metrics: null, basis: 'stated', sort_order: 1,
  }], { status: 'accepted' }).facts

  const list = await get('/api/cvs')
  expect((list.body.cvs as Json[])[0]).toMatchObject({ id: 'current', kind: 'current', label: 'Current profile' })
  const { res, body } = await get('/api/cvs/current')
  expect(res.status).toBe(200)
  const entries = (body.resume as { sections: { type: string; entries?: Json[] }[] }).sections
    .find((section) => section.type === 'experience')!.entries!
  expect(entries).toEqual([
    expect.objectContaining({ organization: 'Acme', bullets: ['Built pipelines.'],
      bullet_sources: [{ kind: 'fact', fact_id: fact!.id, revision: 1, project: 'Pipelines' }] }),
    expect.objectContaining({ organization: 'Initech', bullets: ['Ran reports.'], bullet_sources: [{ kind: 'profile' }] }),
  ])
  expect((await get('/api/cvs/currentx')).res.status).toBe(404)
})

test('POST /api/cvs/:id/edits saves an edit as a new CV with the parent unchanged; uploaded CVs and bad documents are refused', async () => {
  writeProfileFields(db, { fields: {
    name: '<your name>', email: 'you@example.com',
    experience: [{ title: 'Data Engineer', company: 'Acme', location: '', start: '2021', end: 'present', bullets: ['Profile bullet.'] }],
  } })
  const current = await get('/api/cvs/current')
  const document = structuredClone(current.body.resume) as { header: Json; sections: { entries?: { bullets: string[]; bullet_sources?: Json[] }[] }[] }
  const entry = document.sections[0]!.entries![0]!
  entry.bullets = ['Added first.', 'Profile bullet, reworded.']
  entry.bullet_sources = [{ kind: 'user' }, { kind: 'profile', edited: true }]
  document.header.name = '<your edited name>'

  const path = '/api/cvs/current/edits'
  expect((await fetch(`${dash.url}${path}`, { method: 'POST', body: JSON.stringify({ document }) })).status).toBe(403)
  expect((await mutate('POST', path, { document }, { Origin: 'http://evil.example' })).res.status).toBe(403)

  const saved = await mutate('POST', path, { document })
  expect(saved.res.status).toBe(200)
  const id = saved.body.id as number
  expect(saved.body.cv).toMatchObject({ id, kind: 'original', edited_by: 'user' })
  const parentId = (saved.body.cv as { parent_id: number }).parent_id
  expect(parentId).toEqual(expect.any(Number))
  expect((await get(`/api/cvs/${id}`)).body.resume).toEqual(document)
  expect((await get(`/api/cvs/${parentId}`)).body.resume).toEqual(current.body.resume)
  const listed = (await get('/api/cvs')).body.cvs as Json[]
  expect(listed.find((row) => row.id === id)).toMatchObject({ edited_by: 'user', parent_id: parentId })

  const again = await mutate('POST', `/api/cvs/${id}/edits`, { document: { ...document, header: { ...document.header, title: 'Lead' } } })
  expect(again.body.cv).toMatchObject({ parent_id: id, edited_by: 'user' })

  const uploaded = await mutate('POST', `/api/cvs/uploaded/${'a'.repeat(64)}/edits`, { document })
  expect(uploaded.res.status).toBe(400)
  expect(uploaded.body.error).toContain('cannot be edited')
  expect((await mutate('POST', '/api/cvs/9999/edits', { document })).res.status).toBe(404)
  expect((await mutate('POST', '/api/cvs/abc/edits', { document })).res.status).toBe(404)
  const bad = await mutate('POST', path, { document: { ...document, header: { ...document.header, name: ['x'] } } })
  expect(bad.res.status).toBe(400)
  expect(bad.body.error).toContain('document.header.name')
  expect((await mutate('POST', path, {})).res.status).toBe(400)
})

test('PUT and DELETE /api/cvs/base mark and clear the Base CV; the Current Profile is sealed first, an uploaded CV is refused', async () => {
  writeProfileFields(db, { fields: { name: '<your name>', email: 'you@example.com', summary: 'Engineer.' } })
  const path = '/api/cvs/base'
  expect((await fetch(`${dash.url}${path}`, { method: 'PUT', body: JSON.stringify({ id: 'current' }) })).status).toBe(403)
  expect((await mutate('PUT', path, { id: 'current' }, { Origin: 'http://evil.example' })).res.status).toBe(403)

  const current = await mutate('PUT', path, { id: 'current' })
  expect(current.res.status).toBe(200)
  const sealed = current.body.cv as Json
  expect(typeof sealed.id).toBe('number')
  expect(sealed).toMatchObject({ kind: 'original', is_base: true })
  const listed = (await get('/api/cvs')).body.cvs as Json[]
  expect(listed.find((row) => row.id === sealed.id)).toMatchObject({ is_base: true, approved_at: null })
  expect(listed.find((row) => row.id === 'current')).toMatchObject({ is_base: false })

  const { cv: other } = createCv(db, { kind: 'original', label: 'Short', parts: [{ block: 'contact' }] })
  expect((await mutate('PUT', path, { id: other.id })).body.cv).toMatchObject({ id: other.id, is_base: true })
  expect((await get(`/api/cvs/${sealed.id}`)).body.cv).toMatchObject({ is_base: false })

  const uploaded = await mutate('PUT', path, { id: `uploaded/${'a'.repeat(64)}` })
  expect(uploaded.res.status).toBe(400)
  expect(uploaded.body.error).toContain('uploaded CV')
  expect((await mutate('PUT', path, { id: 9999 })).res.status).toBe(404)
  expect((await mutate('PUT', path, { id: 'abc' })).res.status).toBe(404)
  expect((await mutate('PUT', path, {})).res.status).toBe(400)

  expect((await fetch(`${dash.url}${path}`, { method: 'DELETE' })).status).toBe(403)
  expect((await mutate('DELETE', path)).body).toEqual({ cv: null })
  expect(((await get('/api/cvs')).body.cvs as Json[]).some((row) => row.is_base === true)).toBe(false)
})

test('POST /api/cvs/:id/approve records an approval once, with the posting, only with the dashboard headers', async () => {
  const posting = upsertPosting(db, { source: 'manual', url: 'https://example.com/jobs/approve', title: 'T', company: 'Acme' })
  writeProfileFields(db, { fields: { name: '<your name>', email: 'you@example.com' } })
  const { cv } = createCv(db, { kind: 'tailored', postingId: posting.id, parts: [{ block: 'contact' }] })
  const path = `/api/cvs/${cv.id}/approve`
  expect((await fetch(`${dash.url}${path}`, { method: 'POST' })).status).toBe(403)
  expect((await mutate('POST', path, undefined, { Origin: 'http://evil.example' })).res.status).toBe(403)
  expect((await get(`/api/cvs/${cv.id}`)).body.cv).toMatchObject({ approved_at: null })

  const approved = await mutate('POST', path)
  expect(approved.res.status).toBe(200)
  expect(approved.body.approval).toEqual({ cv_id: cv.id, posting_id: posting.id, approved_at: expect.any(String) })
  expect((await mutate('POST', path)).body).toEqual(approved.body)
  expect((await get(`/api/cvs/${cv.id}`)).body.cv).toMatchObject({ approved_at: (approved.body.approval as Json).approved_at })
  expect((await mutate('POST', '/api/cvs/9999/approve')).res.status).toBe(404)
})

test('uploaded resumes still in inbox/ are listed as uploaded and served inline by SHA-256; anything else is a 404', async () => {
  const inbox = join(box.workspace, 'inbox')
  mkdirSync(inbox)
  writeFileSync(join(inbox, 'resume.pdf'), '%PDF-1.4 placeholder')
  writeFileSync(join(inbox, 'notes.md'), '# Placeholder resume')
  writeFileSync(join(inbox, 'linkedin.zip'), 'zip bytes')
  writeFileSync(join(inbox, 'gone.txt'), 'removed later')
  writeFileSync(join(inbox, 'never-imported.docx'), 'docx bytes')
  writeFileSync(join(box.workspace, 'root.pdf'), 'root pdf bytes')
  markImported(box.home, box.workspace, ['inbox/resume.pdf', 'inbox/notes.md', 'inbox/linkedin.zip', 'inbox/gone.txt', 'root.pdf'],
    new Date('2026-12-01T00:00:00Z'))
  const goneSha = sha256File(join(inbox, 'gone.txt'))
  rmSync(join(inbox, 'gone.txt'))
  const sha = (name: string) => sha256File(join(name === 'root.pdf' ? box.workspace : inbox, name))

  const workspaceDash = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined })
  try {
    const list = await (await fetch(`${workspaceDash.url}/api/cvs`)).json() as { cvs: Json[] }
    const uploaded = list.cvs.filter((cv) => cv.kind === 'uploaded')
    expect(uploaded.map((cv) => [cv.label, cv.file_path, cv.created_at])).toEqual([
      ['notes.md', 'inbox/notes.md', '2026-12-01T00:00:00.000Z'],
      ['resume.pdf', 'inbox/resume.pdf', '2026-12-01T00:00:00.000Z'],
    ])
    expect(uploaded[1]!.id).toBe(`uploaded/${sha('resume.pdf')}`)

    const pdf = await fetch(`${workspaceDash.url}/api/cvs/uploaded/${sha('resume.pdf')}`)
    expect(pdf.status).toBe(200)
    expect(pdf.headers.get('content-type')).toBe('application/pdf')
    expect(pdf.headers.get('content-disposition')).toBe('inline; filename="resume.pdf"')
    expect(pdf.headers.get('x-frame-options')).toBe('SAMEORIGIN')
    expect(pdf.headers.get('content-security-policy')).toBe("default-src 'self'")
    expect((await fetch(`${workspaceDash.url}/api/cvs`)).headers.get('x-frame-options')).toBe('DENY')
    expect(await pdf.text()).toBe('%PDF-1.4 placeholder')
    const md = await fetch(`${workspaceDash.url}/api/cvs/uploaded/${sha('notes.md')}`)
    expect(md.headers.get('content-type')).toContain('text/markdown')

    const refused = [sha('root.pdf'), sha('linkedin.zip'), goneSha, 'f'.repeat(64), 'resume.pdf', encodeURIComponent('../root.pdf')]
    for (const value of refused) {
      expect((await fetch(`${workspaceDash.url}/api/cvs/uploaded/${value}`)).status).toBe(404)
    }
  } finally {
    await workspaceDash.close()
  }
})

test('an unreadable import ledger leaves the CV list without uploaded entries and says so on stderr', () => {
  mkdirSync(join(box.workspace, 'inbox'))
  writeFileSync(join(box.workspace, 'inbox', 'resume.pdf'), '%PDF-1.4 placeholder')
  mkdirSync(dirname(importsPath(box.home)), { recursive: true })
  writeFileSync(importsPath(box.home), 'not json')
  const logged: string[] = []
  const write = process.stderr.write
  process.stderr.write = ((chunk: string) => logged.push(String(chunk)) > 0) as typeof process.stderr.write
  try {
    const { status, body } = handleApi({ db, home: box.home, workspace: box.workspace },
      { method: 'GET', path: '/api/cvs', query: new URLSearchParams(), body: undefined })
    expect(status).toBe(200)
    expect((body as { cvs: Json[] }).cvs.filter((cv) => cv.kind === 'uploaded')).toEqual([])
  } finally {
    process.stderr.write = write
  }
  expect(logged.join('')).toContain('uploaded CVs unavailable')
})

test('the CV renderer helpers name sections, the contact line, the Current Profile and uploaded CVs', () => {
  expect(sectionTitle('experience')).toBe('Professional Experience')
  expect(sectionTitle('open_source')).toBe('Open Source')
  expect(contactLine({ name: 'N', title: '', summary: '', contact: { email: 'you@example.com', phone: null, city: 'Springfield', website: '' } }))
    .toBe('you@example.com | Springfield')
  expect(contactLine({
    name: 'N', title: '', summary: '',
    contact: { email: 'you@example.com', phone: '+1 555 0100', city: 'Springfield', linkedin: 'linkedin.com/in/you', github: null, website: 'https://example.com' },
  })).toBe('you@example.com | +1 555 0100 | Springfield | linkedin.com/in/you | https://example.com')
  expect(cvTitle({ id: 7, label: null })).toBe('CV 7')
  expect(cvTitle({ id: 7, label: 'Acme AI Engineer' })).toBe('Acme AI Engineer')
  expect(cvTitle({ id: 'current', label: 'Current profile' })).toBe('Current Profile')
  expect(cvKindLabel('current')).toBe('Live')
  expect(cvKindLabel('uploaded')).toBe('Uploaded')
  expect(fileName('cv/original/resume.pdf')).toBe('resume.pdf')
  expect(uploadedCvUrl('a'.repeat(64))).toBe(`/api/cvs/uploaded/${'a'.repeat(64)}`)
  expect([isPdfFile('inbox/resume.PDF'), isPdfFile('inbox/notes.md'), isPdfFile(null)]).toEqual([true, false, false])
  expect(printTitle({ schema_version: '1.0', header: { name: '<your name>', title: '', summary: '', contact: { email: '' } }, sections: [] }))
    .toBe('<your name> - Resume')
})

test('the CV sheet is Letter or A4 at real size, remembers the paper, and counts pages with their margins', () => {
  expect(PAPERS.letter).toMatchObject({ label: 'Letter', widthPx: 816, heightPx: 1056 })
  expect(PAPERS.a4.widthPx).toBeCloseTo(793.7, 1)
  expect(PAPERS.a4.heightPx).toBeCloseTo(1122.5, 1)
  const stored = new Map<string, string>()
  const storage = { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value) }
  expect(readPaper(storage)).toBe('letter')
  savePaper('a4', storage)
  expect(stored.get(PAPER_KEY)).toBe('a4')
  expect(readPaper(storage)).toBe('a4')
  stored.set(PAPER_KEY, 'legal')
  expect(readPaper(storage)).toBe('letter')
  const broken = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
  expect(readPaper(broken)).toBe('letter')
  expect(() => savePaper('a4', broken)).not.toThrow()

  expect(pageContentHeight('letter')).toBeGreaterThan(1056 - 96 - 4)
  expect(pageContentHeight('letter')).toBeLessThanOrEqual(1056 - 96)
  expect(pageContentHeight('a4')).toBeLessThanOrEqual(PAPERS.a4.heightPx - 96)
  expect(pageContentHeight('a4')).toBeGreaterThan(pageContentHeight('letter'))
})

test('every contact detail but the city links: mailto: for the email, tel: for the phone, the page for a web address', () => {
  const header = {
    name: 'N', title: '', summary: '',
    contact: {
      email: 'you@example.com', phone: '+1 (555) 010-0100', city: 'Springfield',
      linkedin: 'linkedin.com/in/you', github: 'https://github.com/you', website: 'example.com',
    },
  }
  expect(contactParts(header)).toEqual([
    { key: 'email', text: 'you@example.com', href: 'mailto:you@example.com' },
    { key: 'phone', text: '+1 (555) 010-0100', href: 'tel:+15550100100' },
    { key: 'city', text: 'Springfield', href: null },
    { key: 'linkedin', text: 'linkedin.com/in/you', href: 'https://linkedin.com/in/you' },
    { key: 'github', text: 'https://github.com/you', href: 'https://github.com/you' },
    { key: 'website', text: 'example.com', href: 'https://example.com/' },
  ])
  expect(contactParts({ ...header, contact: { email: '', phone: '  ', website: null } })).toEqual([])
  expect(contactHref('email', 'not an email')).toBeNull()
  expect(contactHref('email', 'a@b.c?bcc=x@y.z')).toBeNull()
  expect(contactHref('email', 'a@b.c&cc=x@y.z')).toBeNull()
  expect(contactHref('email', 'a@b.c,x@y.z')).toBeNull()
  expect(contactHref('email', 'you@example.com')).toBe('mailto:you@example.com')
  expect(contactHref('phone', 'ask me')).toBeNull()
  expect(contactHref('website', 'javascript:alert(1)')).toBeNull()
  expect(contactHref('website', 'ftp://example.com')).toBeNull()
  expect(contactHref('linkedin', 'my linkedin')).toBeNull()
  expect(contactHref('github', 'localhost')).toBeNull()
  expect(contactLinkAttributes('https://example.com/')).toEqual({ href: 'https://example.com/', target: '_blank', rel: 'noreferrer' })
  expect(contactLinkAttributes('mailto:you@example.com')).toEqual({ href: 'mailto:you@example.com' })
  expect(contactLinkAttributes('tel:+15550100')).toEqual({ href: 'tel:+15550100' })

  const resume = join(import.meta.dir, '..', 'web', 'src', 'components', 'resume')
  expect(readFileSync(join(resume, 'resume-document.tsx'), 'utf8')).toContain('<ContactLink href={href}>{text}</ContactLink>')
  expect(readFileSync(join(resume, 'contact-link.tsx'), 'utf8')).toContain("'text-inherit no-underline'")
  const editor = readFileSync(join(resume, 'resume-editor.tsx'), 'utf8')
  expect(editor).toContain('href={contactHref(key, contact[key] ?? \'\')}')
  expect(editor).toContain('aria-label={`Open ${label}`}')
})

test('the Applications, Jobs and CVs pages each open their own settings tab in a sheet drawn by the Settings page\'s code', () => {
  const web = join(import.meta.dir, '..', 'web', 'src')
  const read = (...path: string[]) => readFileSync(join(web, ...path), 'utf8')
  expect(read('views', 'applications', 'applications-view.tsx')).toContain('<PageSettingsButton tab="applications" />')
  expect(read('views', 'jobs', 'jobs-view.tsx')).toContain('<PageSettingsButton tab="jobs" />')
  expect(read('views', 'cvs', 'cvs-tabs.tsx')).toContain('<PageSettingsButton tab="cvs" />')
  const button = read('components', 'settings', 'page-settings-button.tsx')
  expect(button).toContain('<SettingsIcon')
  expect(button).toContain('useSettingsForm()')
  expect(button).toContain('<SettingsGroups')
  expect(button).toContain('<SettingsSaveBar form={form} />')
  const settings = read('views', 'settings', 'settings-view.tsx')
  expect(settings).toContain('<SettingsGroups formName="settings"')
  expect(settings).toContain('<SettingsAndProfileSaveBar forms={[form, profile]} />')
  expect(read('App.tsx')).toContain('<SettingsFormContext value={settings}>')
})

test('the Settings page\'s Mode tab and the Applications page\'s Settings sheet draw the one Mode card from the shared form', () => {
  const web = join(import.meta.dir, '..', 'web', 'src')
  const read = (...path: string[]) => readFileSync(join(web, ...path), 'utf8')
  const card = read('components', 'settings', 'mode-card.tsx')
  expect(card).toContain('export function ModeCard')
  expect(card).toContain('aria-labelledby={titleId}')
  expect(card).toContain('A mode sets the Applying, consent and email settings in one go. Save to keep it.')
  expect(card).toContain('Changed, not saved yet:')
  const modeCard = '<ModeCard draft={draft} original={original} onChange={setDraft} />'
  const settings = read('views', 'settings', 'settings-view.tsx')
  expect(settings).toContain(`{id === MODE_TAB && original && ${modeCard}}`)
  expect(settings).not.toContain("id === 'general'")
  expect(settings).not.toContain('function ModeCard')
  const button = read('components', 'settings', 'page-settings-button.tsx')
  expect(button).toContain(`{tab === MODE_TAB && original && ${modeCard}}`)
  expect(button.indexOf('<ModeCard')).toBeLessThan(button.indexOf('<SettingsGroups'))
  expect(button.indexOf('These settings show once their module is on.')).toBeLessThan(button.indexOf('<ModeCard'))
})

test('the print warning reads [cv] page_limit from the settings, falling back to the default', () => {
  expect(pageLimitOf({ cv: { page_limit: 1 } })).toBe(1)
  expect(pageLimitOf({ cv: { page_limit: 3 } })).toBe(3)
  for (const settings of [{}, null, { cv: {} }, { cv: { page_limit: 'two' } }, { cv: { page_limit: 0 } }, { cv: { page_limit: 1.5 } }]) {
    expect(pageLimitOf(settings)).toBe(2)
  }
  const web = join(import.meta.dir, '..', 'web', 'src', 'components', 'resume')
  const printer = readFileSync(join(web, 'print-cv-button.tsx'), 'utf8')
  expect(printer).toContain("fetchJSON<SettingsFileView>('/api/settings')")
  expect(printer).toContain('count > limit')
  expect(printer).toContain('Print Anyway')
})

test('each bullet\'s source is a quiet marker with a popover that never prints, and the Bullets Used column is gone', () => {
  const entry = {
    title: 'Data Engineer', organization: 'Acme', dates: '2021 – Present', bullets: ['Built pipelines.', 'Profile bullet.', 'Old bullet.'],
    bullet_sources: [{ kind: 'fact' as const, fact_id: 4, revision: 2, project: 'Pipelines' }, { kind: 'profile' as const }],
  }
  expect(bulletSourceAt(entry, 0)).toEqual({ kind: 'fact', fact_id: 4, revision: 2, project: 'Pipelines' })
  expect(bulletSourceAt(entry, 1)).toEqual({ kind: 'profile' })
  expect(bulletSourceAt(entry, 2)).toBeNull()
  expect(bulletSourceAt({}, 0)).toBeNull()
  const web = join(import.meta.dir, '..', 'web', 'src')
  expect(existsSync(join(web, 'components', 'resume', 'bullets-used.tsx'))).toBe(false)
  const marker = readFileSync(join(web, 'components', 'resume', 'bullet-source-marker.tsx'), 'utf8')
  expect(marker).toContain('print:hidden')
  expect(marker).toContain('href={FACTS_HREF}')
  expect(marker).toContain('Revision ${source.revision}')
  expect(marker).toContain('From Your Profile')
  expect(readFileSync(join(web, 'components', 'resume', 'entry-section.tsx'), 'utf8')).toContain('<BulletSourceMarker source={source} />')
  for (const view of [join(web, 'views', 'cvs', 'cvs-view.tsx'), join(web, 'views', 'applications', 'cv-section.tsx')]) {
    expect(readFileSync(view, 'utf8')).not.toContain('BulletsUsed')
  }
})

test('the CV editor edits bullets in place, marks a changed one edited, adds, deletes and reorders them with their sources', () => {
  const entry = {
    title: 'Data Engineer', organization: 'Acme', dates: '2021', bullets: ['From a fact.', 'From the profile.'],
    bullet_sources: [{ kind: 'fact' as const, fact_id: 4, revision: 2, project: 'Pipelines' }, { kind: 'profile' as const }],
  }
  expect(setBullet(entry, 0, 'From a fact.')).toBe(entry)
  const edited = setBullet(entry, 0, 'Reworded.')
  expect(edited.bullets).toEqual(['Reworded.', 'From the profile.'])
  expect(edited.bullet_sources).toEqual([{ kind: 'fact', fact_id: 4, revision: 2, project: 'Pipelines', edited: true }, { kind: 'profile' }])
  expect(entry.bullets).toEqual(['From a fact.', 'From the profile.'])
  expect(setBullet(entry, 1, 'Changed.').bullet_sources![1]).toEqual({ kind: 'profile', edited: true })

  const added = addBullet(edited)
  expect(added.bullets).toEqual(['Reworded.', 'From the profile.', ''])
  expect(added.bullet_sources![2]).toEqual({ kind: 'user' })
  expect(setBullet(added, 2, 'Mine.').bullet_sources![2]).toEqual({ kind: 'user' })

  const moved = moveBullet(setBullet(added, 2, 'Mine.'), 2, 0)
  expect(moved.bullets).toEqual(['Mine.', 'Reworded.', 'From the profile.'])
  expect(moved.bullet_sources!.map((source) => source.kind)).toEqual(['user', 'fact', 'profile'])
  const removed = removeBullet(moved, 1)
  expect(removed.bullets).toEqual(['Mine.', 'From the profile.'])
  expect(removed.bullet_sources!.map((source) => source.kind)).toEqual(['user', 'profile'])

  expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
  expect(moveItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'c', 'b'])
  expect(moveItem(['a', 'b'], 0, -1)).toEqual(['a', 'b'])
  expect(moveItem(['a', 'b'], 1, 2)).toEqual(['a', 'b'])

  const document = {
    schema_version: '1.0', header: { name: 'N', title: '', summary: '', contact: { email: 'you@example.com' } },
    sections: [{ type: 'experience', category: 'Experience', entries: [addBullet(entry)] }, { type: 'skills', category: 'Skills', label: 'Tools' }],
  }
  const cleaned = cleanDocument(document)
  expect(cleaned.sections[0]!.entries![0]!.bullets).toEqual(['From a fact.', 'From the profile.'])
  expect(cleaned.sections[0]!.entries![0]!.bullet_sources).toHaveLength(2)
  expect(sameDocument(cleaned, structuredClone(cleaned))).toBe(true)
  expect(sameDocument(cleaned, document)).toBe(false)
  expect(sectionHeading(document.sections[1]!)).toBe('Tools')
  expect(sectionHeading({ type: 'experience', label: '  ' })).toBe('Professional Experience')
  expect(sectionHeading({ type: 'experience' })).toBe('Professional Experience')
  expect(cvEditsPath('current')).toBe('/api/cvs/current/edits')
  expect(cvEditsPath(7)).toBe('/api/cvs/7/edits')
  expect(['current', 'original', 'tailored', 'backfilled', 'uploaded'].map((kind) => canEditCv({ kind }))).toEqual([true, true, true, true, false])
})

test('the CVs page edits in place with drag handles and up and down buttons that never print, and asks before leaving unsaved edits', () => {
  const web = join(import.meta.dir, '..', 'web', 'src')
  const read = (...path: string[]) => readFileSync(join(web, ...path), 'utf8')
  const sortable = read('components', 'resume', 'sortable-list.tsx')
  for (const text of ['useSortable', 'KeyboardSensor', 'restrictToVerticalAxis', 'Move ${label} up', 'Move ${label} down', 'print:hidden']) {
    expect(sortable).toContain(text)
  }
  const editor = read('components', 'resume', 'resume-editor.tsx')
  for (const text of ['label="Name"', 'CONTACT_FIELDS', 'label="Title"', 'label="Summary" multiline', 'label="Section heading"',
    'label="Organization"', 'label="Dates"', 'label="Location"', 'addBullet(entry)', 'removeBullet(entry, index)', 'Add Bullet']) {
    expect(editor).toContain(text)
  }
  expect(editor.match(/<SortableList /g)).toHaveLength(3)
  expect(read('components', 'resume', 'inline-text.tsx')).toContain('scrollHeight')
  const view = ['cvs-view.tsx', 'cv-editing.tsx', 'cv-badges.tsx'].map((file) => read('views', 'cvs', file)).join('\n')
  for (const text of ["'beforeunload'", 'Discard Your Edits?', 'canEditCv(cv.cv)', 'cvEditsPath(id)', '>Edited<', 'Cancel', "'Save'"]) {
    expect(view).toContain(text)
  }
  expect(read('hooks', 'use-cv.ts')).toContain("window.addEventListener('focus', onFocus)")
})

test('GET /api/cvs/:id returns skill parts the CV shows in its Skills section', async () => {
  const [pytorch] = proposeSkills(db, { target_title: 'Staff ML Engineer', skills: [{ name: 'PyTorch', category: 'ML & AI', market_share: 0.6 }] }).added
  const accepted = updateSkill(db, pytorch!.id, { status: 'accepted', level: 'proficient' })
  const { cv } = createCv(db, { kind: 'tailored', parts: [{ skill_revision_id: accepted.revision_id }] })
  const { body } = await get(`/api/cvs/${cv.id}`)
  expect(body.parts).toEqual([expect.objectContaining({
    skill_revision_id: accepted.revision_id, skill: { name: 'PyTorch', category: 'ML & AI', level: 'proficient' },
  })])
  expect(body.resume.sections).toEqual([{ type: 'skills', category: 'Skills', groups: [{ label: 'ML & AI', items: 'PyTorch' }] }])
})

test('an experience entry with no bullets shows No Bullets Yet on screen, linked to the profile facts, never in print', () => {
  const entry = (bullets: string[]) => ({ title: 'Analyst', organization: 'Initech', dates: '2018 – 2021', bullets })
  expect(lacksBullets({ type: 'experience' }, entry([]))).toBe(true)
  expect(lacksBullets({ type: 'experience' }, entry(['Built pipelines.']))).toBe(false)
  expect(lacksBullets({ type: 'projects' }, entry([]))).toBe(false)
  const profileOnly = { ...entry(['Profile bullet.']), bullet_sources: [{ kind: 'profile' as const }] }
  expect(lacksBullets({ type: 'experience' }, profileOnly)).toBe(false)
  expect(routeFromHash(FACTS_HREF)).toEqual({ view: 'cvs', section: 'facts' })
  const renderer = readFileSync(join(import.meta.dir, '..', 'web', 'src', 'components', 'resume', 'entry-section.tsx'), 'utf8')
  const hint = renderer.slice(renderer.indexOf('lacksBullets(section, entry)'), renderer.indexOf('</p>', renderer.indexOf('No Bullets Yet')))
  expect(hint).toContain('No Bullets Yet')
  expect(hint).toContain('print:invisible')
  expect(hint).toContain('href={FACTS_HREF}')
})

test('the panel shows the submission fields as read-only rows, the confirmation as a link', () => {
  const rows = submissionRows({
    applied_via: 'ashby', approval: 'confirm_each: as filled', approved_at: '2026-12-01',
    confirmation_url: 'https://jobs.example.com/thanks', confirmation_ref: null,
  })
  expect(rows.map((row) => row.label)).toEqual(['Applied Via', 'Approval', 'Approved At', 'Confirmation', 'Confirmation Ref'])
  expect(rows.find((row) => row.label === 'Confirmation')).toEqual({ label: 'Confirmation', value: 'https://jobs.example.com/thanks', link: true })
  expect(rows.find((row) => row.label === 'Confirmation Ref')!.value).toBeNull()
  const sheet = readFileSync(join(import.meta.dir, '..', 'web', 'src', 'views', 'applications', 'application-sheet.tsx'), 'utf8')
  expect(sheet).toContain('<SubmissionFields app={app} />')
  expect(sheet).toContain('<CvSection cvId={app.cv_id} postingId={app.posting_id} />')
  expect(sheet).toContain('id="f-note"')
})

test('the CVs page is a sidebar view, and printing uses the print stylesheet, never an inline style or script', async () => {
  expect(VIEWS).toContain('cvs')
  expect(routeFromHash('#cvs')).toEqual({ view: 'cvs', section: null })
  const web = join(import.meta.dir, '..', 'web', 'src')
  expect(readFileSync(join(web, 'components', 'layout', 'app-shell.tsx'), 'utf8')).toMatch(/view: 'cvs', label: 'CVs'/)
  const printer = readFileSync(join(web, 'components', 'resume', 'print-cv-button.tsx'), 'utf8')
  expect(printer).toContain('window.print()')
  expect(printer).toContain('<div className={PRINT_ROOT_CLASS} data-paper={paper}><CvSheet')
  expect(printer).not.toMatch(/react-to-print|<style|<iframe/)
  const css = (await (await fetch(`${dash.url}/style.css`)).text()).replace(/\s+/g, '')
  expect(css).toContain('@page{size:letter;margin:0}')
  expect(css).toMatch(/@pagecv-letter\{size:letter;margin:0\}/)
  expect(css).toMatch(/@pagecv-a4\{size:A4;margin:0\}/i)
  expect(css).toContain('.cv-print-root[data-paper=letter]{page:cv-letter}')
  expect(css).toContain('.cv-print-root[data-paper=a4]{page:cv-a4}')
  expect(css).toMatch(/:has\(>\.cv-print-root\)>:not\(\.cv-print-root\)\{display:none!important\}/)
  expect(css).toMatch(/box-decoration-break:clone/)
  expect(css).toMatch(/print-color-adjust:exact/)
  expect(css).toMatch(/break-inside:avoid/)
  expect(css).toMatch(/break-after:avoid/)
  expect(css).toContain('.cv-print-root[data-cv-page-start]{break-before:page}')
  expect(css).toMatch(/@mediascreen\{\[data-cv-page-start\]\{padding-top:var\(--cv-page-push,0(px)?\)\}\}/)
})

test('GET /api/postings pages past 500 with a total and rejects out-of-range limit and offset with 400', async () => {
  for (let n = 100; n < 616; n++) {
    upsertPosting(db, { source: 'manual', url: `https://jobs.example.com/${n}`, title: `Engineer ${n}`, company: 'Acme' })
  }
  const first = (await get('/api/postings')).body
  expect(first).toMatchObject({ total: 520, limit: 50, offset: 0 })
  expect(first.postings).toHaveLength(50)
  const tail = await get('/api/postings?offset=500')
  expect(tail.res.status).toBe(200)
  expect(tail.body).toMatchObject({ total: 520, limit: 50, offset: 500 })
  expect(tail.body.postings).toHaveLength(20)
  expect((await get('/api/postings?limit=200')).body.postings).toHaveLength(200)
  expect((await get('/api/postings?status=saved&offset=0&limit=10')).body).toMatchObject({ total: 1, limit: 10 })
  for (const query of ['limit=0', 'limit=201', 'offset=-1', 'limit=abc']) {
    expect((await get(`/api/postings?${query}`)).res.status).toBe(400)
  }
})

test('mutations without the dashboard header or from a foreign origin get 403', async () => {
  const bare = await fetch(`${dash.url}/api/applications/${ids.acme}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'offered' }),
  })
  expect(bare.status).toBe(403)
  expect((await bare.json() as Json).error).toContain('X-JobDuck-Dashboard')
  const foreign = await mutate('PATCH', `/api/applications/${ids.acme}`, { status: 'offered' }, { Origin: 'https://evil.example' })
  expect(foreign.res.status).toBe(403)
  expect((await mutate('DELETE', `/api/applications/${ids.acme}`, undefined, { 'X-JobDuck-Dashboard': '0' })).res.status).toBe(403)
  expect(listEvents(db, ids.acme)).toHaveLength(2)
})

test('PATCH status with occurred_at writes a dated dashboard event and returns the joined row', async () => {
  const { res, body } = await mutate('PATCH', `/api/applications/${ids.acme}`, {
    status: 'interviewing', note: 'phone screen', occurred_at: '2026-04-02',
  })
  expect(res.status).toBe(200)
  expect(body).toMatchObject({ id: ids.acme, status: 'interviewing', company: 'Acme' })
  const last = listEvents(db, ids.acme).at(-1)!
  expect(last).toMatchObject({
    from_status: 'applied', to_status: 'interviewing', source: 'dashboard', note: 'phone screen', occurred_at: '2026-04-02',
  })
  const detail = (await get(`/api/applications/${ids.acme}`)).body
  expect(detail.application.status).toBe('interviewing')
  expect(detail.events).toHaveLength(3)
  expect(detail.events.at(-1).occurred_at).toBe('2026-04-02')
})

test('PATCH status without occurred_at gets 400 except for pending, and a bad date gets 400', async () => {
  const path = `/api/applications/${ids.acme}`
  const missing = await mutate('PATCH', path, { status: 'interviewing' })
  expect(missing.res.status).toBe(400)
  expect(missing.body.error).toBe('occurred_at is required when changing status')
  const invalid = await mutate('PATCH', path, { status: 'interviewing', occurred_at: '2026-13-45' })
  expect(invalid.res.status).toBe(400)
  expect(invalid.body.error).toContain('occurred_at must be an ISO date')
  expect((await mutate('PATCH', path, { status: 'interviewing', occurred_at: 'x'.repeat(41) })).res.status).toBe(400)
  expect(listEvents(db, ids.acme)).toHaveLength(2)
  const reason = await mutate('PATCH', `/api/applications/${ids.beta}`, { status: 'pending', pending_reason: 'Upload the transcript.' })
  expect(reason.res.status).toBe(200)
  expect(reason.body.pending_reason).toBe('Upload the transcript.')
})

test('PATCH to no_response needs no occurred_at, but other close statuses still do', async () => {
  const denied = await mutate('PATCH', `/api/applications/${ids.acme}`, { status: 'deny_by_employer' })
  expect(denied.res.status).toBe(400)
  expect(denied.body.error).toBe('occurred_at is required when changing status')
  expect(getApplication(db, ids.acme)?.status).toBe('applied')
  const silent = await mutate('PATCH', `/api/applications/${ids.acme}`, { status: 'no_response', note: 'Never heard back' })
  expect(silent.res.status).toBe(200)
  expect(silent.body.status).toBe('no_response')
  expect(listEvents(db, ids.acme).at(-1)).toMatchObject({
    from_status: 'applied', to_status: 'no_response', note: 'Never heard back', occurred_at: null,
  })
  const badDate = await mutate('PATCH', `/api/applications/${ids.beta}`, { status: 'no_response', occurred_at: '2026-13-45' })
  expect(badDate.res.status).toBe(400)
  expect(badDate.body.error).toContain('occurred_at must be an ISO date')
})

test('PATCH backwards, to the same status, a second applied or out of a closed status gets 400', async () => {
  const back = await mutate('PATCH', `/api/applications/${ids.gamma}`, { status: 'applied', occurred_at: '2026-04-01' })
  expect(back.res.status).toBe(400)
  expect(back.body.error).toContain('cannot move application')
  expect((await mutate('PATCH', `/api/applications/${ids.acme}`, { status: 'saved', occurred_at: '2026-04-01' })).res.status).toBe(400)
  expect((await mutate('PATCH', `/api/applications/${ids.acme}`, { status: 'pending', pending_reason: 'Wait.' })).res.status).toBe(400)
  const closed = await mutate('PATCH', `/api/applications/${ids.acme}`, { status: 'no_response', occurred_at: '2026-05-01' })
  expect(closed.body).toMatchObject({ status: 'no_response', closed_at: '2026-05-01' })
  const reopen = await mutate('PATCH', `/api/applications/${ids.acme}`, { status: 'offered', occurred_at: '2026-05-02' })
  expect(reopen.res.status).toBe(400)
  expect(reopen.body.error).toContain('is closed (no_response)')
  expect(getApplication(db, ids.acme)?.status).toBe('no_response')
})

test('PATCH to pending needs a pending_reason, stores it, and any later status clears it', async () => {
  const path = `/api/applications/${ids.delta}`
  const missing = await mutate('PATCH', path, { status: 'pending' })
  expect(missing.res.status).toBe(400)
  expect(missing.body.error).toContain('pending_reason')
  expect((await mutate('PATCH', path, { status: 'pending', pending_reason: '   ' })).res.status).toBe(400)
  expect((await mutate('PATCH', path, { status: 'pending', pending_reason: 'x'.repeat(501) })).res.status).toBe(400)
  expect((await mutate('PATCH', path, { status: 'offered', pending_reason: 'Call back' })).res.status).toBe(400)
  expect((await mutate('PATCH', path, { pending_reason: 'Call back' })).res.status).toBe(400)
  expect(listEvents(db, ids.delta)).toHaveLength(1)

  const saved = getApplication(db, ids.delta)!
  const pending = await mutate('PATCH', path, {
    status: 'pending', pending_reason: ' Answer the visa question. ', expected_updated_at: saved.updated_at,
  })
  expect(pending.res.status).toBe(200)
  expect(pending.body).toMatchObject({ status: 'pending', pending_reason: 'Answer the visa question.', applied_at: null })
  const reworded = await mutate('PATCH', path, { status: 'pending', pending_reason: 'Answer the visa question by Friday.' })
  expect(reworded.body.pending_reason).toBe('Answer the visa question by Friday.')
  const applied = await mutate('PATCH', path, { status: 'applied', occurred_at: '2026-04-03' })
  expect(applied.body).toMatchObject({ status: 'applied', pending_reason: null, applied_at: '2026-04-03' })
  expect(listEvents(db, ids.delta).map((event) => event.to_status)).toEqual(['saved', 'pending', 'pending', 'applied'])
  expect((await get('/api/applications?status=pending')).body.map((row: Json) => row.id)).toEqual([ids.beta])

  const unsubmitted = await mutate('PATCH', `/api/applications/${ids.beta}`, { status: 'saved', occurred_at: '2026-04-03' })
  expect(unsubmitted.res.status).toBe(200)
  expect(unsubmitted.body).toMatchObject({ status: 'saved', pending_reason: null, applied_at: null })
})

test('PATCH /api/events/:id edits a status entry date and note and syncs applied_at, with version checks', async () => {
  const appliedEvent = listEvents(db, ids.acme).at(-1)!
  const stale = await mutate('PATCH', `/api/events/${appliedEvent.id}`, { expected_updated_at: '2000-01-01T00:00:00.000Z', occurred_at: '2026-03-01' })
  expect(stale.res.status).toBe(409)
  const current = getApplication(db, ids.acme)!
  const edited = await mutate('PATCH', `/api/events/${appliedEvent.id}`, {
    expected_updated_at: current.updated_at, occurred_at: '2026-03-01', note: 'Applied on the careers page',
  })
  expect(edited.res.status).toBe(200)
  expect(edited.body).toMatchObject({ id: appliedEvent.id, occurred_at: '2026-03-01', note: 'Applied on the careers page' })
  expect(getApplication(db, ids.acme)?.applied_at).toBe('2026-03-01')
  expect((await mutate('PATCH', `/api/events/${appliedEvent.id}`, { occurred_at: 'yesterday' })).res.status).toBe(400)
  expect((await mutate('PATCH', `/api/events/${appliedEvent.id}`, { status: 'offered' })).res.status).toBe(400)
  expect((await mutate('PATCH', '/api/events/9999', { occurred_at: '2026-03-01' })).res.status).toBe(404)
  const { stage } = addStage(db, ids.acme, { kind: 'interviewing', stageType: 'phone_screen' })
  const refused = await mutate('PATCH', `/api/events/${stage.id}`, { occurred_at: '2026-03-02' })
  expect(refused.res.status).toBe(400)
  expect(refused.body.error).toContain('stage')
  db.prepare('UPDATE applications SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), ids.acme)
  expect((await mutate('PATCH', `/api/events/${appliedEvent.id}`, { occurred_at: '2026-03-01' })).res.status).toBe(404)
})

test('DELETE /api/events/:id undoes only the latest status entry, with version checks', async () => {
  const [created, appliedEvent] = listEvents(db, ids.acme)
  const stale = await mutate('DELETE', `/api/events/${appliedEvent!.id}`, { expected_updated_at: '2000-01-01T00:00:00.000Z' })
  expect(stale.res.status).toBe(409)
  const first = await mutate('DELETE', `/api/events/${created!.id}`, {})
  expect(first.res.status).toBe(400)
  expect(first.body.error).toBe('only the latest status entry can be undone')
  const current = getApplication(db, ids.acme)!
  const undone = await mutate('DELETE', `/api/events/${appliedEvent!.id}`, { expected_updated_at: current.updated_at })
  expect(undone.res.status).toBe(200)
  expect(undone.body.id).toBe(appliedEvent!.id)
  expect(getApplication(db, ids.acme)).toMatchObject({ status: 'saved', applied_at: null })
  expect((await mutate('DELETE', `/api/events/${appliedEvent!.id}`, {})).res.status).toBe(404)
  expect((await mutate('DELETE', '/api/events/9999', {})).res.status).toBe(404)
  expect((await mutate('DELETE', `/api/events/${created!.id}`, { extra: 1 })).res.status).toBe(400)
})

test('note and override updates do not write events', async () => {
  const { body } = await mutate('PATCH', `/api/applications/${ids.beta}`, {
    note: 'Recruiter: Dana', title_override: 'Senior ML Engineer', company_override: 'Beta', location_override: '',
  })
  expect(body).toMatchObject({
    note: 'Recruiter: Dana', title: 'Senior ML Engineer', company: 'Beta', location: 'New York',
    posting_title: 'ML Engineer', location_override: null,
  })
  expect(listEvents(db, ids.beta)).toHaveLength(2)
  expect((await get('/api/applications?q=senior')).body.map((row: Json) => row.id)).toEqual([ids.beta])
})

test('invalid bodies get 400 and unknown ids 404', async () => {
  expect((await mutate('PATCH', `/api/applications/${ids.acme}`, { status: 'withdrawn' })).res.status).toBe(400)
  expect((await mutate('PATCH', `/api/applications/${ids.acme}`, { surprise: true })).res.status).toBe(400)
  const broken = await fetch(`${dash.url}/api/applications/${ids.acme}`, {
    method: 'PATCH', headers: { 'X-JobDuck-Dashboard': '1' }, body: '{not json',
  })
  expect(broken.status).toBe(400)
  expect((await broken.json() as Json).error).toBeString()
  const huge = await mutate('PATCH', `/api/applications/${ids.acme}`, { note: 'x'.repeat(1100 * 1024) })
  expect(huge.res.status).toBe(413)
  expect((await mutate('PATCH', '/api/applications/999', { note: 'x' })).res.status).toBe(404)
  expect((await get('/api/applications/999')).res.status).toBe(404)
})

test('DELETE hides the row', async () => {
  const { res } = await mutate('DELETE', `/api/applications/${ids.gamma}`)
  expect(res.status).toBe(200)
  expect((await get('/api/applications')).body.map((row: Json) => row.id)).not.toContain(ids.gamma)
  expect((await get(`/api/applications/${ids.gamma}`)).res.status).toBe(404)
  expect((await get('/api/summary')).body.counts.interviewing).toBe(0)
  expect((await mutate('DELETE', `/api/applications/${ids.gamma}`)).res.status).toBe(404)
})

test('outcomes queue: list, match and dismiss', async () => {
  const first = insertOutcome(db, {
    message_id: 'm1', kind: 'rejection', company: 'Acme', received_at: '2026-10-01T00:00:00.000Z', status: 'needs_match',
  })
  const second = insertOutcome(db, {
    message_id: 'm2', kind: 'rejection', company: 'Unknown', received_at: '2026-10-02T00:00:00.000Z', status: 'needs_match',
  })
  expect((await get('/api/summary')).body.needs_match).toBe(2)
  expect((await get('/api/outcomes?status=needs_match')).body).toHaveLength(2)

  const unsafe = await fetch(`${dash.url}/api/outcomes/${first.id}/match`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ application_id: ids.acme }),
  })
  expect(unsafe.status).toBe(403)

  expect((await mutate('POST', `/api/outcomes/${first.id}/match`, {})).res.status).toBe(400)
  const matched = await mutate('POST', `/api/outcomes/${first.id}/match`, { application_id: ids.acme })
  expect(matched.res.status).toBe(200)
  expect(matched.body.outcome).toMatchObject({ status: 'matched', matched_by: 'dashboard', application_id: ids.acme })
  expect(matched.body.application.status).toBe('deny_by_employer')
  expect(listEvents(db, ids.acme).at(-1)).toMatchObject({ to_status: 'deny_by_employer', source: 'dashboard' })

  expect((await mutate('POST', `/api/outcomes/${second.id}/dismiss`)).body.status).toBe('dismissed')
  expect((await get('/api/outcomes?status=needs_match')).body).toEqual([])
  expect(listOutcomes(db).map((o) => o.status).sort()).toEqual(['dismissed', 'matched'])
  expect((await mutate('POST', '/api/outcomes/999/dismiss')).res.status).toBe(404)
})

test('an interview outcome: match holds it, confirm needs the dashboard header and records the round', async () => {
  writeFileSync(settingsPath(box.home), '[track]\nauto_apply_interview_signals = false\n')
  const signal = insertOutcome(db, {
    message_id: 'i1', kind: 'interview_invite', company: 'Acme', received_at: '2026-10-01T00:00:00.000Z',
    status: 'needs_match', scheduled_at: '2026-10-08',
  })
  const matched = await mutate('POST', `/api/outcomes/${signal.id}/match`, { application_id: ids.acme })
  expect(matched.res.status).toBe(200)
  expect(matched.body.outcome.status).toBe('awaiting_confirm')
  expect(matched.body.application.status).not.toBe('deny_by_employer')
  expect((await get('/api/outcomes?status=awaiting_confirm')).body.map((o: Json) => o.id)).toEqual([signal.id])

  const unsafe = await fetch(`${dash.url}/api/outcomes/${signal.id}/confirm`, { method: 'POST' })
  expect(unsafe.status).toBe(403)
  const confirmed = await mutate('POST', `/api/outcomes/${signal.id}/confirm`)
  expect(confirmed.res.status).toBe(200)
  expect(confirmed.body.outcome.status).toBe('matched')
  expect(confirmed.body.stage).toMatchObject({ stage_type: 'other', scheduled_at: '2026-10-08', source: 'dashboard' })
  expect((await mutate('POST', `/api/outcomes/${signal.id}/confirm`)).res.status).toBe(409)
})

test('/api/outcomes returns candidates as an array', async () => {
  const candidates = [{ application_id: ids.acme, company: 'Acme', title: 'AI Engineer', score: 0.5 }]
  insertOutcome(db, {
    message_id: 'c1', kind: 'rejection', company: 'Acme', received_at: '2026-10-01T00:00:00.000Z',
    status: 'needs_match', candidates,
  })
  insertOutcome(db, { message_id: 'c2', kind: 'rejection', received_at: '2026-10-02T00:00:00.000Z', status: 'needs_match' })
  const body = (await get('/api/outcomes')).body as { message_id: string; candidates: unknown }[]
  expect(Object.fromEntries(body.map((row) => [row.message_id, row.candidates]))).toEqual({ c1: candidates, c2: [] })
})

test('profile: GET reads the database fields, PUT saves and a stale revision gets 409', async () => {
  const first = await get('/api/profile')
  expect(first.res.status).toBe(200)
  expect(Object.keys(first.body).sort()).toEqual(['fields', 'missing_fields', 'revision'])
  expect(first.body.fields.name).toBe('')
  expect(first.body.fields.summary).toBe('')

  const saved = await mutate('PUT', '/api/profile', {
    fields: { name: '<your name>', summary: 'Builds at Acme.' }, revision: first.body.revision,
  })
  expect(saved.res.status).toBe(200)
  expect(saved.body.fields).toMatchObject({ name: '<your name>', summary: 'Builds at Acme.' })
  expect(saved.body.revision).not.toBe(first.body.revision)

  const stale = await mutate('PUT', '/api/profile', { fields: { name: 'x' }, revision: first.body.revision })
  expect(stale.res.status).toBe(409)
  const bad = await mutate('PUT', '/api/profile', { fields: { nickname: 'x' } })
  expect(bad.res.status).toBe(400)
  expect(bad.body.error).toContain('nickname')
  expect((await get('/api/profile')).body.fields.name).toBe('<your name>')
})

test('settings: PUT saves, rejects unknown keys and stale revisions, and needs the dashboard header', async () => {
  const first = await get('/api/settings')
  expect(first.body.settings.modules.track).toBe(false)
  const next = structuredClone(first.body.settings)
  next.modules.track = true

  const bare = await fetch(`${dash.url}/api/settings`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: next }),
  })
  expect(bare.status).toBe(403)

  const saved = await mutate('PUT', '/api/settings', { settings: next, revision: first.body.revision })
  expect(saved.res.status).toBe(200)
  expect(saved.body.settings.modules.track).toBe(true)
  expect((await mutate('PUT', '/api/settings', { settings: next, revision: first.body.revision })).res.status).toBe(409)
  const unknown = await mutate('PUT', '/api/settings', { settings: { ...next, modules: { ...next.modules, fly: true } } })
  expect(unknown.res.status).toBe(400)
  expect((await get('/api/settings')).body.settings.modules.track).toBe(true)
})

test('the Sort Mail Daily switch saves [schedule] sort_mail through PUT /api/settings', async () => {
  const first = await get('/api/settings')
  expect(first.body.settings.schedule.sort_mail).toBe(false)
  const field = SETTINGS_GROUPS.find((group) => group.title === 'Email Tracking')!.fields.find((each) => each.key === 'schedule.sort_mail')!
  const next = withField(structuredClone(first.body.settings), field, true)
  const saved = await mutate('PUT', '/api/settings', { settings: next, revision: first.body.revision })
  expect(saved.res.status).toBe(200)
  expect(saved.body.settings.schedule.sort_mail).toBe(true)
  expect(readFileSync(settingsPath(box.home), 'utf8')).toMatch(/^sort_mail = true/m)
})

test('wizard payloads save targets and modules through PUT /api/profile and /api/settings', () => {
  const ctx = { db, home: box.home }
  const call = (method: string, path: string, body?: unknown) =>
    handleApi(ctx, { method, path, query: new URLSearchParams(), body }) as { status: number; body: Json }

  const first = call('GET', '/api/profile')
  const quiz = call('PUT', '/api/profile', {
    fields: { work_modes: ['remote'], company_stages: ['startup'] },
    revision: first.body.revision,
  })
  expect(quiz.status).toBe(200)
  const targets = call('PUT', '/api/profile', {
    fields: { target_titles: ['Software Engineer'], locations: ['Remote'], seniority: ['senior'], pay_floor: 120000 },
    revision: quiz.body.revision,
  })
  expect(targets.status).toBe(200)

  const profile = call('GET', '/api/profile').body
  expect(profile.fields).toMatchObject({
    work_modes: ['remote'], company_stages: ['startup'], target_titles: ['Software Engineer'],
    locations: ['Remote'], seniority: ['senior'], pay_floor: 120000,
  })

  const current = call('GET', '/api/settings').body
  const settings = structuredClone(current.settings)
  settings.modules = { ...settings.modules, apply: true, find: true, track: true }
  expect(call('PUT', '/api/settings', { settings, revision: current.revision }).status).toBe(200)
  expect(call('GET', '/api/settings').body.settings.modules).toMatchObject({ apply: true, find: true, track: true, cv: false })
})

const upload = (name: string, bytes: Buffer, origin = dash) => fetch(`${origin.url}/api/inbox`, {
  method: 'POST',
  headers: { 'X-JobDuck-Dashboard': '1', 'Content-Type': 'application/json', Origin: origin.url },
  body: JSON.stringify({ name, data: bytes.toString('base64') }),
})

test('a file at the wizard upload limit fits the inbox body limit after base64 and JSON encoding', async () => {
  expect(MAX_UPLOAD_BYTES).toBe(INBOX_MAX_FILE_BYTES)
  expect(INBOX_TYPES).toEqual(INBOX_EXTENSIONS)
  const inbox = join(box.workspace, 'inbox')
  mkdirSync(inbox)
  const withInbox = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined })
  try {
    const name = `${'a'.repeat(251)}.pdf`
    const res = await upload(name, Buffer.alloc(MAX_UPLOAD_BYTES, 0x61), withInbox)
    expect(res.status).toBe(200)
    expect(statSync(join(inbox, name)).size).toBe(MAX_UPLOAD_BYTES)
  } finally {
    await withInbox.close()
  }
})

test('POST /api/inbox is refused with 409 when the workspace has no inbox/', async () => {
  const res = await upload('resume.pdf', Buffer.from('%PDF-1.4'))
  expect(res.status).toBe(409)
  expect((await res.json() as Json).error).toContain('inbox/')
})

test('POST /api/inbox writes the decoded file with mode 0600 and never overwrites', async () => {
  const inbox = join(box.workspace, 'inbox')
  mkdirSync(inbox)
  const withInbox = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined })
  try {
    const bytes = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0x10])
    const first = await upload('Resume.PDF', bytes, withInbox)
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({ path: join(inbox, 'Resume.PDF'), name: 'Resume.PDF' })
    expect(readFileSync(join(inbox, 'Resume.PDF'))).toEqual(bytes)
    expect(statSync(join(inbox, 'Resume.PDF')).mode & 0o777).toBe(0o600)

    const second = await upload('Resume.PDF', Buffer.from('again'), withInbox)
    expect((await second.json() as Json).name).toBe('Resume-1.PDF')
    expect(readFileSync(join(inbox, 'Resume.PDF'))).toEqual(bytes)
    expect(readFileSync(join(inbox, 'Resume-1.PDF'), 'utf8')).toBe('again')
    expect(statSync(join(inbox, 'Resume-1.PDF')).mode & 0o777).toBe(0o600)

    const escaped = await upload('../../linkedin.zip', Buffer.from('PK'), withInbox)
    expect((await escaped.json() as Json).path).toBe(join(inbox, 'linkedin.zip'))

    const large = await upload('export.csv', Buffer.alloc(2 * 1024 * 1024, 0x61), withInbox)
    expect(large.status).toBe(200)
    expect((await upload('huge.pdf', Buffer.alloc(16 * 1024 * 1024), withInbox)).status).toBe(413)

    for (const name of ['resume.exe', 'notes', '../../.bashrc', '..\\.profile', '.hidden.pdf', '', `${'é'.repeat(126)}.pdf`]) {
      const refused = await upload(name, Buffer.from('x'), withInbox)
      expect(refused.status).toBe(400)
    }
    const unsafe = await fetch(`${withInbox.url}/api/inbox`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'a.pdf', data: 'eA==' }),
    })
    expect(unsafe.status).toBe(403)
    expect(readdirSync(inbox).sort()).toEqual(['Resume-1.PDF', 'Resume.PDF', 'export.csv', 'linkedin.zip'])
    expect(existsSync(join(box.root, 'linkedin.zip'))).toBe(false)
  } finally {
    await withInbox.close()
  }
})

test('stages: POST advances applied to interviewing, PATCH outcome, DELETE, and GET detail includes stages', async () => {
  const types = (await get('/api/stage-types')).body
  expect(types.interviewing).toContain('phone_screen')
  expect(types.offered).toEqual(['verbal', 'written'])
  expect(types.outcomes).toContain('pending')

  const contacts = [{ name: 'Dana Lee', title: 'Recruiter', email: 'dana@acme.example' }]
  const added = await mutate('POST', `/api/applications/${ids.acme}/stages`, {
    kind: 'interviewing', stage_type: 'phone_screen', scheduled_at: '2026-11-03', note: 'intro call', contacts,
  })
  expect(added.res.status).toBe(200)
  expect(added.body.application.status).toBe('interviewing')
  expect(added.body.stage).toMatchObject({
    to_status: 'interviewing', stage_type: 'phone_screen', scheduled_at: '2026-11-03', outcome: 'pending',
    note: 'intro call', source: 'dashboard', contacts,
  })
  const stageId = added.body.stage.id

  const detail = (await get(`/api/applications/${ids.acme}`)).body
  expect(detail.application.status).toBe('interviewing')
  expect(detail.stages).toHaveLength(1)
  expect(detail.stages[0]).toMatchObject({ id: stageId, stage_type: 'phone_screen', contacts })

  const patched = await mutate('PATCH', `/api/stages/${stageId}`, { outcome: 'advanced', note: '' })
  expect(patched.res.status).toBe(200)
  expect(patched.body).toMatchObject({ id: stageId, outcome: 'advanced', note: null, contacts })

  const removed = await mutate('DELETE', `/api/stages/${stageId}`)
  expect(removed.res.status).toBe(200)
  expect((await get(`/api/applications/${ids.acme}`)).body.stages).toEqual([])
})

test('stages: mismatched kind and stage_type get 400, unknown ids 404, and mutations need the dashboard header', async () => {
  const mismatched = await mutate('POST', `/api/applications/${ids.acme}/stages`, { kind: 'interviewing', stage_type: 'verbal' })
  expect(mismatched.res.status).toBe(400)
  expect(mismatched.body.error).toContain('verbal')
  const badContact = await mutate('POST', `/api/applications/${ids.acme}/stages`, {
    kind: 'interviewing', stage_type: 'technical', contacts: [{ name: '' }],
  })
  expect(badContact.res.status).toBe(400)
  expect((await mutate('POST', '/api/applications/999/stages', { kind: 'offered', stage_type: 'verbal' })).res.status).toBe(404)
  expect((await mutate('PATCH', '/api/stages/999', { outcome: 'advanced' })).res.status).toBe(404)
  expect((await mutate('DELETE', '/api/stages/999')).res.status).toBe(404)
  const created = listEvents(db, ids.acme)[0]!
  expect((await mutate('PATCH', `/api/stages/${created.id}`, { outcome: 'advanced' })).res.status).toBe(404)

  const offer = await mutate('POST', `/api/applications/${ids.acme}/stages`, { kind: 'offered', stage_type: 'written' })
  expect(offer.body.application.status).toBe('offered')
  expect((await mutate('PATCH', `/api/stages/${offer.body.stage.id}`, { stage_type: 'onsite' })).res.status).toBe(400)

  const bare = await fetch(`${dash.url}/api/applications/${ids.beta}/stages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'interviewing', stage_type: 'onsite' }),
  })
  expect(bare.status).toBe(403)
  const bareDelete = await fetch(`${dash.url}/api/stages/${offer.body.stage.id}`, { method: 'DELETE' })
  expect(bareDelete.status).toBe(403)
  expect((await get(`/api/applications/${ids.beta}`)).body.stages).toEqual([])
  expect((await get(`/api/applications/${ids.acme}`)).body.stages).toHaveLength(1)
})

test('PATCH pay fields and location overrides round-trips, invalid values get 400', async () => {
  const pay = {
    salary_min: 150000, salary_max: 190000, salary_offered: 180000, rsu: 40000, options: 0, bonus: 15000,
    sign_on: 10000, relocation_fee: 5000, currency: 'usd', country_override: 'US', state_override: 'NY', city_override: 'New York',
  }
  const { res, body } = await mutate('PATCH', `/api/applications/${ids.beta}`, pay)
  expect(res.status).toBe(200)
  expect(body).toMatchObject({ ...pay, currency: 'USD' })
  expect((await get(`/api/applications/${ids.beta}`)).body.application).toMatchObject({ ...pay, currency: 'USD' })

  const cleared = await mutate('PATCH', `/api/applications/${ids.beta}`, { bonus: null, city_override: '', currency: '' })
  expect(cleared.body).toMatchObject({ bonus: null, city_override: null, currency: null, salary_min: 150000 })

  for (const bad of [{ salary_min: -1 }, { rsu: 1.5 }, { currency: 'US' }, { country_override: 'us' }, { salary_max: '100' }]) {
    expect((await mutate('PATCH', `/api/applications/${ids.beta}`, bad)).res.status).toBe(400)
  }
  expect((await get(`/api/applications/${ids.beta}`)).body.application.salary_min).toBe(150000)
  const bare = await fetch(`${dash.url}/api/applications/${ids.beta}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ salary_min: 1 }),
  })
  expect(bare.status).toBe(403)
})

const seedFacts = () => saveFacts(db, [
  {
    slug: 'acme-001', company: 'Acme', role: 'Data Engineer', project: 'Pipeline Migration', category: 'action',
    action: 'Migrated nightly batch jobs to a workflow orchestrator.', metrics: '14 jobs', basis: 'stated',
  },
  {
    slug: 'acme-002', company: 'Acme', role: 'Data Engineer', project: 'Pipeline Migration', category: 'outcome',
    action: 'Added retries to flaky jobs.', basis: 'inferred', confidence: 'medium', rationale: 'Migrations usually need it.',
  },
]).facts

test('profile facts: GET filters by status, PATCH accepts and edits, DELETE removes', async () => {
  const [first, second] = seedFacts()
  const all = await get('/api/profile-facts')
  expect(all.res.status).toBe(200)
  expect(all.body.facts.map((fact: Json) => fact.slug)).toEqual(['acme-001', 'acme-002'])
  expect((await get('/api/profile-facts?status=accepted')).body.facts).toEqual([])

  const accepted = await mutate('PATCH', `/api/profile-facts/${first!.id}`, { status: 'accepted' })
  expect(accepted.res.status).toBe(200)
  expect(accepted.body).toMatchObject({ id: first!.id, status: 'accepted', action: first!.action })
  const onlyAccepted = await get('/api/profile-facts?status=accepted')
  expect(onlyAccepted.body.facts.map((fact: Json) => fact.id)).toEqual([first!.id])
  expect((await get('/api/profile-facts?status=proposed')).body.facts.map((fact: Json) => fact.id)).toEqual([second!.id])

  const edited = await mutate('PATCH', `/api/profile-facts/${second!.id}`, {
    action: 'Added retries with backoff to flaky jobs.', outcome: 'Fewer reruns.', metrics: '',
  })
  expect(edited.res.status).toBe(200)
  expect(edited.body).toMatchObject({ action: 'Added retries with backoff to flaky jobs.', outcome: 'Fewer reruns.', metrics: null })
  expect(edited.body.status).toBe('proposed')

  const removed = await mutate('DELETE', `/api/profile-facts/${second!.id}`)
  expect(removed.res.status).toBe(200)
  expect(removed.body.id).toBe(second!.id)
  expect(getFact(db, second!.id)).toBeUndefined()
})

test('profile facts: invalid patches get 400, unknown ids 404, and mutations need the dashboard header', async () => {
  const [first] = seedFacts()
  for (const bad of [{ status: 'deleted' }, { action: '' }, { basis: 'inferred', rationale: null }, { unknown: 1 }]) {
    expect((await mutate('PATCH', `/api/profile-facts/${first!.id}`, bad)).res.status).toBe(400)
  }
  expect((await get('/api/profile-facts?status=deleted')).res.status).toBe(400)
  expect((await mutate('PATCH', '/api/profile-facts/999', { status: 'accepted' })).res.status).toBe(404)
  expect((await mutate('DELETE', '/api/profile-facts/999')).res.status).toBe(404)

  const bare = await fetch(`${dash.url}/api/profile-facts/${first!.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }),
  })
  expect(bare.status).toBe(403)
  expect((await fetch(`${dash.url}/api/profile-facts/${first!.id}`, { method: 'DELETE' })).status).toBe(403)
  expect(getFact(db, first!.id)).toMatchObject({ status: 'proposed', action: first!.action })
})

const seedSkills = () => proposeSkills(db, { target_title: 'Staff ML Engineer', skills: [
  { name: 'PyTorch', category: 'ML & AI', market_share: 0.62 },
  { name: 'Kubernetes', category: 'Cloud & Infra', market_share: 0.4 },
] }).added

test('skills: GET lists by status, PATCH accepts with a level, renames and moves, POST adds an accepted user skill', async () => {
  const [pytorch, k8s] = seedSkills()
  const all = await get('/api/skills')
  expect(all.res.status).toBe(200)
  expect(all.body.skills.map((skill: Json) => [skill.name, skill.status, skill.market_share, skill.target_title])).toEqual([
    ['PyTorch', 'proposed', 0.62, 'Staff ML Engineer'], ['Kubernetes', 'proposed', 0.4, 'Staff ML Engineer'],
  ])
  expect((await get('/api/skills?status=accepted')).body.skills).toEqual([])

  const accepted = await mutate('PATCH', `/api/skills/${pytorch!.id}`, { status: 'accepted', level: 'expert' })
  expect(accepted.res.status).toBe(200)
  expect(accepted.body.skill).toMatchObject({ id: pytorch!.id, status: 'accepted', level: 'expert', source: 'market' })
  const rejected = await mutate('PATCH', `/api/skills/${k8s!.id}`, { status: 'rejected' })
  expect(rejected.body.skill).toMatchObject({ status: 'rejected' })
  const moved = await mutate('PATCH', `/api/skills/${pytorch!.id}`, { name: 'PyTorch Lightning', category: 'Tools', level: null })
  expect(moved.body.skill).toMatchObject({ name: 'PyTorch Lightning', category: 'Tools', level: null, status: 'accepted' })
  expect(moved.body.skill.revision_id).toBeGreaterThan(accepted.body.skill.revision_id)

  const added = await mutate('POST', '/api/skills', { name: 'Rust', category: 'Languages', level: 'familiar' })
  expect(added.res.status).toBe(200)
  expect(added.body.skill).toMatchObject({ name: 'Rust', category: 'Languages', level: 'familiar', source: 'user', status: 'accepted' })
  const restored = await mutate('POST', '/api/skills', { name: 'k8s' })
  expect(restored.body.skill).toMatchObject({ id: k8s!.id, status: 'accepted', category: 'Other' })
  expect((await get('/api/skills?status=accepted')).body.skills.map((skill: Json) => skill.name))
    .toEqual(['PyTorch Lightning', 'k8s', 'Rust'])
})

test('skills: GET adds years by [apply] skill_years, PATCH and POST take since, a bad since gets 400', async () => {
  const [pytorch] = seedSkills()
  writeProfileFields(db, { fields: { years_experience: 11 } })
  const firstUsed = String(new Date().getFullYear() - 4)
  const dated = await mutate('PATCH', `/api/skills/${pytorch!.id}`, { status: 'accepted', since: firstUsed })
  expect(dated.body.skill).toMatchObject({ since: firstUsed })
  expect((await mutate('POST', '/api/skills', { name: 'Rust', since: firstUsed })).body.skill).toMatchObject({ since: firstUsed })
  const yearsOf = async () => (await get('/api/skills')).body.skills.map((skill: Json) => [skill.name, skill.since, skill.years])
  expect(await yearsOf()).toEqual([['PyTorch', firstUsed, 4], ['Kubernetes', null, 11], ['Rust', firstUsed, 4]])
  writeFileSync(settingsPath(box.home), '[apply]\nskill_years = "overall"\n')
  expect(await yearsOf()).toEqual([['PyTorch', firstUsed, 11], ['Kubernetes', null, 11], ['Rust', firstUsed, 11]])
  for (const since of ['20', '2020-13', '2020/01']) {
    expect((await mutate('PATCH', `/api/skills/${pytorch!.id}`, { since })).res.status).toBe(400)
  }
})

test('skills: bad input gets 400, a taken name 409, unknown ids 404, and mutations need the dashboard header', async () => {
  const [pytorch, k8s] = seedSkills()
  for (const bad of [{ status: 'maybe' }, { level: 'guru' }, { category: 'Spells' }, { name: '  ' }, { unknown: 1 }]) {
    expect((await mutate('PATCH', `/api/skills/${pytorch!.id}`, bad)).res.status).toBe(400)
  }
  expect((await mutate('POST', '/api/skills', { name: '' })).res.status).toBe(400)
  expect((await mutate('POST', '/api/skills', { name: 'Go', source: 'market' })).res.status).toBe(400)
  expect((await get('/api/skills?status=deleted')).res.status).toBe(400)
  expect((await mutate('PATCH', `/api/skills/${k8s!.id}`, { name: 'pytorch' })).res.status).toBe(409)
  await mutate('PATCH', `/api/skills/${pytorch!.id}`, { status: 'accepted' })
  expect((await mutate('POST', '/api/skills', { name: 'Py Torch' })).res.status).toBe(409)
  expect((await mutate('PATCH', '/api/skills/999', { status: 'accepted' })).res.status).toBe(404)

  const bare = await fetch(`${dash.url}/api/skills/${k8s!.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'accepted' }),
  })
  expect(bare.status).toBe(403)
  const foreign = await mutate('POST', '/api/skills', { name: 'Go' }, { Origin: 'http://evil.example.com' })
  expect(foreign.res.status).toBe(403)
  expect(listSkills(db).map((skill) => [skill.name, skill.status])).toEqual([['PyTorch', 'accepted'], ['Kubernetes', 'proposed']])
})

const STALE = 'changed since you opened it; reloaded'
const tick = () => Bun.sleep(5)

test('PATCH /api/applications/:id with a stale expected_updated_at gets 409 and writes nothing', async () => {
  const opened = getApplication(db, ids.acme)!.updated_at
  await tick()
  const agent = updateApplicationFields(db, ids.acme, { note: 'agent note' })
  const stale = await mutate('PATCH', `/api/applications/${ids.acme}`, { note: 'dashboard note', expected_updated_at: opened })
  expect(stale.res.status).toBe(409)
  expect(stale.body.error).toBe(STALE)
  expect(getApplication(db, ids.acme)).toMatchObject({ note: 'agent note', updated_at: agent.updated_at })
  const staleStatus = await mutate('PATCH', `/api/applications/${ids.acme}`, { status: 'offered', expected_updated_at: opened })
  expect(staleStatus.res.status).toBe(409)
  expect(listEvents(db, ids.acme)).toHaveLength(2)

  const fresh = await mutate('PATCH', `/api/applications/${ids.acme}`, {
    note: 'dashboard note', expected_updated_at: agent.updated_at,
  })
  expect(fresh.res.status).toBe(200)
  expect(fresh.body.note).toBe('dashboard note')
  expect((await mutate('PATCH', `/api/applications/${ids.acme}`, { note: 'no token' })).res.status).toBe(200)
})

test('DELETE /api/applications/:id with a stale expected_updated_at gets 409 and keeps the row', async () => {
  const opened = getApplication(db, ids.gamma)!.updated_at
  await tick()
  const agent = updateApplicationFields(db, ids.gamma, { note: 'agent note' })
  expect((await mutate('DELETE', `/api/applications/${ids.gamma}`, { expected_updated_at: opened })).res.status).toBe(409)
  expect(getApplication(db, ids.gamma)).toBeDefined()
  expect((await mutate('DELETE', `/api/applications/${ids.gamma}`, { expected_updated_at: agent.updated_at })).res.status).toBe(200)
  expect(getApplication(db, ids.gamma)).toBeUndefined()
})

test('stage POST, PATCH and DELETE check expected_updated_at against the parent application', async () => {
  const { stage, application } = addStage(db, ids.acme, { kind: 'interviewing', stageType: 'phone_screen' })
  await tick()
  const agent = updateApplicationFields(db, ids.acme, { note: 'agent note' })

  const stalePatch = await mutate('PATCH', `/api/stages/${stage.id}`, { outcome: 'advanced', expected_updated_at: application.updated_at })
  expect(stalePatch.res.status).toBe(409)
  expect(stalePatch.body.error).toBe(STALE)
  const staleAdd = await mutate('POST', `/api/applications/${ids.acme}/stages`, {
    kind: 'interviewing', stage_type: 'technical', expected_updated_at: application.updated_at,
  })
  expect(staleAdd.res.status).toBe(409)
  expect((await mutate('DELETE', `/api/stages/${stage.id}`, { expected_updated_at: application.updated_at })).res.status).toBe(409)
  const unchanged = (await get(`/api/applications/${ids.acme}`)).body
  expect(unchanged.stages).toHaveLength(1)
  expect(unchanged.stages[0].outcome).toBe('pending')
  expect(unchanged.application.updated_at).toBe(agent.updated_at)

  const patched = await mutate('PATCH', `/api/stages/${stage.id}`, { outcome: 'advanced', expected_updated_at: agent.updated_at })
  expect(patched.res.status).toBe(200)
  expect(patched.body.outcome).toBe('advanced')
  const touched = getApplication(db, ids.acme)!.updated_at
  expect((await mutate('DELETE', `/api/stages/${stage.id}`, { expected_updated_at: touched })).res.status).toBe(200)
})

test('PATCH and DELETE /api/profile-facts/:id with a stale expected_updated_at get 409 and write nothing', async () => {
  const [first] = seedFacts()
  await tick()
  const agent = updateFact(db, first!.id, { outcome: 'Agent outcome.' })
  const stale = await mutate('PATCH', `/api/profile-facts/${first!.id}`, { status: 'accepted', expected_updated_at: first!.updated_at })
  expect(stale.res.status).toBe(409)
  expect(stale.body.error).toBe(STALE)
  expect((await mutate('DELETE', `/api/profile-facts/${first!.id}`, { expected_updated_at: first!.updated_at })).res.status).toBe(409)
  expect(getFact(db, first!.id)).toMatchObject({ status: 'proposed', outcome: 'Agent outcome.', updated_at: agent.updated_at })

  const fresh = await mutate('PATCH', `/api/profile-facts/${first!.id}`, { status: 'accepted', expected_updated_at: agent.updated_at })
  expect(fresh.res.status).toBe(200)
  expect(fresh.body).toMatchObject({ status: 'accepted', outcome: 'Agent outcome.' })
})

test('renaming a fact to another fact\'s slug gets 409', async () => {
  const [first, second] = seedFacts()
  const taken = await mutate('PATCH', `/api/profile-facts/${second!.id}`, { slug: first!.slug })
  expect(taken.res.status).toBe(409)
  expect(taken.body.error).toBe(`slug ${first!.slug} is already used by fact ${first!.id}`)
  expect(getFact(db, second!.id)!.slug).toBe(second!.slug)
})

test('fact skills and tools are capped at 20 entries of at most 60 characters', async () => {
  const [first] = seedFacts()
  const many = Array.from({ length: 21 }, (_, n) => `skill_${n}`)
  expect((await mutate('PATCH', `/api/profile-facts/${first!.id}`, { skills: many })).res.status).toBe(400)
  expect((await mutate('PATCH', `/api/profile-facts/${first!.id}`, { tools: ['a'.repeat(61)] })).res.status).toBe(400)
  expect((await mutate('PATCH', `/api/profile-facts/${first!.id}`, { skills: many.slice(0, 20), tools: ['a'.repeat(60)] })).res.status)
    .toBe(200)
})

const rawPatch = (host: string, origin: string, path: string, body: unknown) => new Promise<{ status: number, body: Json }>((resolve, reject) => {
  const payload = JSON.stringify(body)
  const req = request({
    host: '127.0.0.1', port: dash.port, path, method: 'PATCH',
    headers: { Host: host, Origin: origin, 'X-JobDuck-Dashboard': '1', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
  }, res => {
    let data = ''
    res.on('data', chunk => { data += chunk })
    res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) }))
  })
  req.on('error', reject)
  req.end(payload)
})

test('a page served from localhost:<port> can mutate', async () => {
  const local = `localhost:${dash.port}`
  const ok = await rawPatch(local, `http://${local}`, `/api/applications/${ids.acme}`, { status: 'interviewing', occurred_at: '2026-04-02' })
  expect(ok.status).toBe(200)
  for (const origin of ['http://evil.example', 'https://evil.example', `http://localhost:${dash.port + 1}`]) {
    const refused = await rawPatch(local, origin, `/api/applications/${ids.acme}`, { status: 'offered' })
    expect(refused.status).toBe(403)
    expect(refused.body.error).toBe('cross-origin request refused')
  }
})

test('the CVs page renders Experience Facts and Skills in its tabs, and Profile renders neither', () => {
  const web = join(import.meta.dir, '..', 'web', 'src')
  const read = (...path: string[]) => readFileSync(join(web, ...path), 'utf8')
  const tabs = read('views', 'cvs', 'cvs-tabs.tsx')
  for (const part of ['<CvsView', '<FactsView', '<SkillsView', '<TabsTrigger']) expect(tabs).toContain(part)
  expect(read('App.tsx')).toContain('<CvsTabs')
  const profile = read('views', 'profile', 'profile-view.tsx')
  for (const part of ['FactsView', 'SkillsView', 'useProfileFacts', 'useProfileSkills']) expect(profile).not.toContain(part)
})

describe('Sort Mail API', () => {
  const EMAIL_TEXT = 'Subject: Your application to Zeta was received, jane@example.com'
  const gmail = (tool: string) => `mcp__claude_ai_Gmail__${tool}`
  const initLine = (status: string) => JSON.stringify({
    type: 'system', subtype: 'init', session_id: 's1',
    mcp_servers: [{ name: 'claude.ai Gmail', status }], tools: CLAUDE_GMAIL_CONNECTOR.tools.map(gmail),
  })
  const resultLine = (result: string) => JSON.stringify({ type: 'result', result, permission_denials: [] })
  const SORTED = `${EMAIL_TEXT}\n${RESULT_MARKER} {"applications":3,"rejections":1,"untouched":12}`
  const EXPIRY_NOTICE = 'Your sign-in expires on 2026-12-24. Run claude auth login or claude setup-token to renew.'

  interface Script { stdout?: string; stderr?: string }

  /** A fake host playing one script per call; each call waits for the gate before it answers. */
  function fakeHost(scripts: Script[], gate: Promise<void> = Promise.resolve()) {
    const calls: string[][] = []
    const runHost: HostRunner = async (argv, options) => {
      calls.push(argv)
      const script = scripts[calls.length - 1] ?? { stdout: '' }
      await gate
      let stdout = ''
      for (const line of (script.stdout ?? '').split('\n')) {
        stdout += `${line}\n`
        if (options.onLine?.(line) === 'stop') break
      }
      recordReportedThreads(options.env.JOBDUCK_HOME, stdout)
      return { exitCode: 0, timedOut: false, output: stdout + (script.stderr ?? ''), stdout, stderr: script.stderr ?? '' }
    }
    return { runHost, calls }
  }

  function gated() {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    return { gate, release: () => release() }
  }

  let mail: Dashboard | undefined
  afterEach(async () => {
    await mail?.close()
    mail = undefined
  })

  async function mailDashboard(runHost: HostRunner, track = true, mailAccount = TEST_MAIL_ACCOUNT) {
    writeFileSync(settingsPath(box.home),
      `[modules]\ntrack = ${track}\n\n[track]\nmail_account = "${mailAccount}"\n\n[schedule]\nhost = "claude"\n`)
    mail = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined, mailSort: { runHost } })
    return mail
  }

  const call = async (target: Dashboard, method: string, headers: Record<string, string> = {}) => {
    const res = await fetch(`${target.url}/api/mail/sort`, {
      method, headers: method === 'GET' ? {} : { 'X-JobDuck-Dashboard': '1', Origin: target.url, ...headers },
    })
    return { res, body: await res.json() as Json }
  }

  async function settle(target: Dashboard) {
    for (let tries = 0; tries < 200; tries += 1) {
      const view = await call(target, 'GET')
      if (!view.body.running) return view
      await Bun.sleep(5)
    }
    throw new Error('the sort never finished')
  }

  test('GET before any sort reports no status, the [schedule] host with its label and connect guide', async () => {
    const target = await mailDashboard(fakeHost([]).runHost)
    const { res, body } = await call(target, 'GET')
    expect(res.status).toBe(200)
    expect(body).toMatchObject({
      status: { last: null, connected: null }, lastSorted: null, running: false, host: { id: 'claude', label: 'Claude Code' },
      summary: null, signInFix: null, signInWarning: null,
    })
    expect(body.connectGuide.url).toContain('code.claude.com')
  })

  test('POST starts a dashboard sort on the [schedule] host and answers 202; a second POST while it runs answers 409', async () => {
    const { gate, release } = gated()
    const host = fakeHost([{ stdout: initLine('connected') }, { stdout: resultLine(SORTED) }], gate)
    const target = await mailDashboard(host.runHost)
    const started = await call(target, 'POST')
    expect(started.res.status).toBe(202)
    expect(started.body.running).toBe(true)
    expect(started.body.status.last).toMatchObject({ source: 'dashboard', host: 'claude', finished_at: null })
    const again = await call(target, 'POST')
    expect(again.res.status).toBe(409)
    expect(again.body.running).toBe(true)
    release()
    const done = await settle(target)
    expect(host.calls).toHaveLength(2)
    expect(host.calls[0]![0]).toBe('claude')
    expect(done.body.status).toMatchObject({ connected: true, last: { outcome: 'sorted', applications: 3, rejections: 1, untouched: 12 } })
    expect(done.body.lastSorted).toMatchObject({ outcome: 'sorted', applications: 3 })
    expect(done.body.summary).toBe('sorted 3 applications, 1 rejection, 12 untouched')
    for (const fragment of ['Zeta', 'jane@example.com', 'Subject']) expect(JSON.stringify(done.body)).not.toContain(fragment)
  })

  test('POST answers 409 while the store reports a sort in flight from another process', async () => {
    const host = fakeHost([])
    const target = await mailDashboard(host.runHost)
    startMailSort(db, { source: 'schedule', host: 'claude', now: new Date() })
    expect((await call(target, 'GET')).body.running).toBe(true)
    expect((await call(target, 'POST')).res.status).toBe(409)
    expect(host.calls).toHaveLength(0)
  })

  test('POST refuses a request without the dashboard header or with a foreign Origin', async () => {
    const host = fakeHost([])
    const target = await mailDashboard(host.runHost)
    expect((await fetch(`${target.url}/api/mail/sort`, { method: 'POST' })).status).toBe(403)
    expect((await call(target, 'POST', { Origin: 'http://evil.example' })).res.status).toBe(403)
    expect((await call(target, 'POST', { 'X-JobDuck-Dashboard': '0' })).res.status).toBe(403)
    expect((await call(target, 'PUT')).res.status).toBe(405)
    expect(host.calls).toHaveLength(0)
  })

  test('a no_mail_tool run reports not connected with its detail and keeps the last successful sort', async () => {
    const host = fakeHost([{ stdout: initLine('connected') }, { stdout: resultLine(SORTED) }, { stdout: initLine('needs-auth') }])
    const target = await mailDashboard(host.runHost)
    await call(target, 'POST')
    await settle(target)
    expect((await call(target, 'POST')).res.status).toBe(202)
    const { body } = await settle(target)
    expect(body.status).toMatchObject({ connected: false, last: { outcome: 'no_mail_tool', detail: 'claude.ai Gmail: needs-auth' } })
    expect(body.lastSorted).toMatchObject({ outcome: 'sorted', applications: 3, rejections: 1, untouched: 12 })
    expect(body.summary).toBe('no_mail_tool: claude.ai Gmail: needs-auth')
  })

  test('a signed-out run returns the sign-in fix, and an expiring sign-in returns it as a warning', async () => {
    let target = await mailDashboard(fakeHost([{ stderr: 'Not logged in · Please run /login' }]).runHost)
    await call(target, 'POST')
    let view = (await settle(target)).body
    expect(view.status.last).toMatchObject({ outcome: 'signed_out' })
    expect(view.signInFix).toBe(CLAUDE_SIGN_IN_FIX)
    expect(view.signInWarning).toBeNull()
    await target.close()

    target = await mailDashboard(fakeHost([{ stdout: initLine('connected') }, { stdout: resultLine(SORTED), stderr: EXPIRY_NOTICE }]).runHost)
    await call(target, 'POST')
    view = (await settle(target)).body
    expect(view.status.last).toMatchObject({ outcome: 'sorted' })
    expect(view.signInWarning).toBe(CLAUDE_SIGN_IN_FIX)
  })

  test('with the track module off the sort fails without starting the host, and the summary says why', async () => {
    const host = fakeHost([])
    const target = await mailDashboard(host.runHost, false)
    expect((await call(target, 'POST')).res.status).toBe(202)
    const { body } = await settle(target)
    expect(host.calls).toHaveLength(0)
    expect(body.status.last).toMatchObject({ outcome: 'failed', error: TRACK_MODULE_OFF_ERROR })
    expect(body.summary).toBe(`failed: ${TRACK_MODULE_OFF_ERROR}`)
  })

  test('with no Applications mail account the POST is a client error, spawns no host and records no sort', async () => {
    const host = fakeHost([])
    const target = await mailDashboard(host.runHost, true, '')
    const { res, body } = await call(target, 'POST')
    expect(res.status).toBe(400)
    expect(body).toEqual({ error: MAIL_ACCOUNT_NOT_SET_ERROR })
    const view = (await call(target, 'GET')).body
    expect(view).toMatchObject({ running: false, mailAccountSet: false, status: { last: null } })
    expect(host.calls).toHaveLength(0)
  })

  test('the mail sort view says whether the Applications mail account is set', async () => {
    const target = await mailDashboard(fakeHost([]).runHost)
    expect((await call(target, 'GET')).body.mailAccountSet).toBe(true)
  })

  test('close aborts a sort whose host never ends, returns within the grace period and records the stop', async () => {
    const signals: AbortSignal[] = []
    const neverEnds: HostRunner = (_argv, options) => {
      if (options.signal) signals.push(options.signal)
      return new Promise(() => undefined)
    }
    const target = await mailDashboard(neverEnds)
    expect((await call(target, 'POST')).res.status).toBe(202)
    for (let tries = 0; signals.length === 0 && tries < 200; tries += 1) await Bun.sleep(5)
    expect(signals).toHaveLength(1)
    const started = Date.now()
    await target.close()
    expect(Date.now() - started).toBeLessThan(MAIL_SORT_STOP_GRACE_MS + 1_000)
    expect(signals[0]!.aborted).toBe(true)
    expect(lastMailSort(db)).toMatchObject({ source: 'dashboard', outcome: 'failed', error: SORT_MAIL_STOPPED_ERROR })
    expect(lastMailSort(db)!.finished_at).not.toBeNull()
  })
})
