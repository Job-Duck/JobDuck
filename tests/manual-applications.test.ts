import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { type Json, type Sandbox, migratedDb, sandbox } from './helpers'
import type { Db } from '../src/engine/db/client'
import {
  getApplication, getApplicationWithPosting, listEvents, listPostingsWithApplications, setStatus, softDeleteApplication,
  updateApplicationFields,
} from '../src/engine/db/applications'
import { getPosting, upsertPosting } from '../src/engine/db/postings'
import {
  APPLICATIONS_DIR, DocumentPathError, DocumentRejectedError, FALLBACK_SLUG, JOB_DESCRIPTION_FILE,
  JOB_DESCRIPTION_MAX_BYTES, COMPANY_SLUG_MAX_LENGTH, applicationDocuments, attachJobDescription, companySlug,
  resolveDocumentPath,
} from '../src/engine/applications/documents'
import { DuplicateApplicationError, createManualApplication, postingsToRead } from '../src/engine/applications/manual'
import { sha256Of } from '../src/engine/onboarding/ledger'
import { onboardingStatus, serverInstructions } from '../src/engine/onboarding/status'
import { ensureHome } from '../src/engine/common/paths'
import type { FetchLike } from '../src/engine/sources/freehire/client'
import type { LookupLike } from '../src/engine/posting/fetch'
import { createServer } from '../src/mcp/server'

let box: Sandbox
let db: Db
let network: string[]
const realFetch = globalThis.fetch

beforeEach(() => {
  box = sandbox()
  ensureHome(box.home)
  db = migratedDb(box.home)
  network = []
  globalThis.fetch = (async (input: unknown) => {
    network.push(String(input))
    throw new Error('no network in tests')
  }) as unknown as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
  db.close()
  box.cleanup()
})

const pdf = (text = 'job description') => new TextEncoder().encode(`%PDF-1.7\n${text}\n%%EOF`)
const filesUnder = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).sort() : [])

describe('createManualApplication', () => {
  test('saves an application with no URL as an unresolved manual posting from the dashboard, with no network call', () => {
    const row = createManualApplication(db, {
      company: ' Acme ', title: 'Data Engineer', status: 'applied', appliedAt: '2026-11-30', note: 'Referred by a friend',
    }).application
    expect(row).toMatchObject({ company: 'Acme', title: 'Data Engineer', url: null, status: 'applied', applied_at: '2026-11-30' })
    expect(row.note).toBe('Referred by a friend')
    const posting = getPosting(db, row.posting_id)!
    expect(posting).toMatchObject({ source: 'manual', url: null, url_key: null, resolved_at: null, description: null })
    expect(listEvents(db, row.id)).toMatchObject([
      { from_status: null, to_status: 'applied', source: 'dashboard', occurred_at: '2026-11-30', note: 'Referred by a friend' },
    ])
    expect(network).toEqual([])
  })

  test('an add with status saved records one saved creation event', () => {
    const row = createManualApplication(db, { company: 'Acme', title: 'Engineer', status: 'saved' }).application
    expect(listEvents(db, row.id)).toMatchObject([{ from_status: null, to_status: 'saved', source: 'dashboard' }])
  })

  test('two applications without a URL get two postings', () => {
    const first = createManualApplication(db, { company: 'Acme', title: 'Engineer', status: 'saved' }).application
    const second = createManualApplication(db, { company: 'Acme', title: 'Engineer', status: 'saved' }).application
    expect(second.posting_id).not.toBe(first.posting_id)
  })

  test('saves an application with a URL and refuses the same URL while it has a live application, naming it', () => {
    const row = createManualApplication(db, { company: 'Acme', title: 'Engineer', url: 'https://acme.example.com/jobs/1', status: 'saved' }).application
    expect(row).toMatchObject({ url: 'https://acme.example.com/jobs/1', status: 'saved', applied_at: null })
    expect(getPosting(db, row.posting_id)).toMatchObject({ source: 'manual', url_key: 'acme.example.com/jobs/1', resolved_at: null })

    let error: unknown
    try {
      createManualApplication(db, { company: 'Acme', title: 'Engineer', url: 'https://www.acme.example.com/jobs/1/', status: 'applied' }).application
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(DuplicateApplicationError)
    expect((error as DuplicateApplicationError).applicationId).toBe(row.id)
    expect((error as Error).message).toContain(`#${row.id}`)

    softDeleteApplication(db, row.id)
    const again = createManualApplication(db, { company: 'Acme', title: 'Engineer', url: 'https://acme.example.com/jobs/1', status: 'saved' }).application
    expect(again.posting_id).toBe(row.posting_id)
    expect(network).toEqual([])
  })

  test('refuses a role closed as deny_by_employer 89 days ago, naming the old id and reopen date, and reopens it at 91', () => {
    const url = 'https://acme.example.com/jobs/1'
    const first = createManualApplication(db, { company: 'Acme', title: 'Engineer', url, status: 'applied' }).application
    const closed = setStatus(db, first.id, 'deny_by_employer', { occurredAt: '2026-01-01' })
    const events = listEvents(db, first.id)
    const add = (days: number) => createManualApplication(db, { company: 'Acme', title: 'Engineer', url, status: 'applied' },
      { reapplyAfterDays: 90, now: new Date(2026, 0, 1 + days, 12) })

    let error: unknown
    try {
      add(89)
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(DuplicateApplicationError)
    expect((error as DuplicateApplicationError).applicationId).toBe(first.id)
    expect((error as Error).message).toContain(`application ${first.id}`)
    expect((error as Error).message).toContain('2026-04-01')

    expect(getApplication(db, first.id)).toEqual(closed)
    expect(listEvents(db, first.id)).toEqual(events)

    const again = add(91)
    expect(again.reopened).toBe(true)
    expect(again.application).toMatchObject({
      id: first.id, posting_id: first.posting_id, status: 'applied', closed_at: null, closed_by: null, reapplied_from: null,
    })
    expect(db.prepare('SELECT COUNT(*) AS n FROM applications WHERE posting_id = ?').get(first.posting_id)).toEqual({ n: 1 })
    const reapply = listEvents(db, first.id).at(-1)!
    expect(reapply).toMatchObject({ from_status: 'deny_by_employer', to_status: 'applied', source: 'dashboard' })
    expect(JSON.parse(reapply.metadata!)).toMatchObject({
      reapply: true, previous: { applied_at: closed.applied_at, cv_id: closed.cv_id, confirmation_url: null },
    })
    expect(() => add(200)).toThrow(`already has a live application, #${first.id}`)
  })

  test('a new URL creates its application and says it did not reopen one', () => {
    const added = createManualApplication(db, { company: 'Acme', title: 'Engineer', url: 'https://acme.example.com/jobs/9', status: 'saved' })
    expect(added.reopened).toBe(false)
    expect(added.application.status).toBe('saved')
  })

  test('an accepted application never lets the same URL be added again', () => {
    const url = 'https://acme.example.com/jobs/2'
    const first = createManualApplication(db, { company: 'Acme', title: 'Engineer', url, status: 'applied' }).application
    setStatus(db, first.id, 'accepted', { occurredAt: '2026-01-01' })
    expect(() => createManualApplication(db, { url, status: 'saved' }, { reapplyAfterDays: 0, now: new Date(2030, 0, 1) }).application)
      .toThrow(DuplicateApplicationError)
  })

  test('saves an application with no company or title, both stored empty until read', () => {
    const row = createManualApplication(db, { url: 'https://boards.example.com/acme/jobs/9', status: 'saved' }).application
    expect(row).toMatchObject({ company: '', title: '' })
    const blank = createManualApplication(db, { company: '  ', title: '', status: 'saved' }).application
    expect(getPosting(db, blank.posting_id)).toMatchObject({ company: '', title: '', source: 'manual', resolved_at: null })
  })

  test('a URL search already saved keeps its company and title when the user adds it without them', () => {
    const known = upsertPosting(db, { source: 'freehire', url: 'https://acme.example.com/jobs/7', title: 'Engineer', company: 'Acme' })
    const row = createManualApplication(db, { url: 'https://acme.example.com/jobs/7', status: 'saved' }).application
    expect(row.posting_id).toBe(known.id)
    expect(row).toMatchObject({ company: 'Acme', title: 'Engineer' })
  })

  test('refuses a URL that is not http(s), an unknown status and a bad date', () => {
    const base = { company: 'Acme', title: 'Engineer', status: 'saved' as const }
    expect(() => createManualApplication(db, { ...base, url: 'ftp://acme.example.com/jobs/1' }).application).toThrow('http or https')
    expect(() => createManualApplication(db, { ...base, url: 'not a url' }).application).toThrow('http or https')
    expect(() => createManualApplication(db, { ...base, status: 'offered' as never }).application).toThrow('status must be one of saved, applied')
    expect(() => createManualApplication(db, { ...base, status: 'applied', appliedAt: 'yesterday' }).application).toThrow('applied_at')
    expect(db.prepare('SELECT COUNT(*) AS n FROM applications').get()).toEqual({ n: 0 })
  })

  test('a blank URL counts as none', () => {
    expect(createManualApplication(db, { company: 'Acme', title: 'Engineer', url: '  ', status: 'saved' }).application.url).toBeNull()
  })
})

describe('upsertPosting', () => {
  test('a posting with a null URL is always a new row', () => {
    const first = upsertPosting(db, { source: 'manual', url: null, title: 'Engineer', company: 'Acme' })
    const second = upsertPosting(db, { source: 'manual', url: null, title: 'Engineer', company: 'Acme' })
    expect(second.id).not.toBe(first.id)
    expect(second).toMatchObject({ url: null, url_key: null })
  })
})

describe('companySlug', () => {
  test('is lowercase ASCII words joined by hyphens, capped, with a fallback when no ASCII letter is left', () => {
    expect(companySlug('Acme, Inc.')).toBe('acme-inc')
    expect(companySlug('  Café Société  ')).toBe('cafe-societe')
    expect(companySlug('3M')).toBe('3m')
    expect(companySlug('株式会社')).toBe(FALLBACK_SLUG)
    expect(companySlug('123 456')).toBe(FALLBACK_SLUG)
    expect(companySlug('')).toBe(FALLBACK_SLUG)
    const long = companySlug(`${'a'.repeat(COMPANY_SLUG_MAX_LENGTH - 1)} bcd`)
    expect(long.length).toBeLessThanOrEqual(COMPANY_SLUG_MAX_LENGTH)
    expect(long).not.toEndWith('-')
  })
})

describe('attachJobDescription', () => {
  const create = (company = 'Acme Corp') => createManualApplication(db, { company, title: 'Engineer', status: 'applied' }).application

  test('writes applications/<company-slug>-<id>/job-description.pdf and records its path and SHA-256', () => {
    const row = create()
    const bytes = pdf()
    const view = attachJobDescription(db, box.workspace, row.id, bytes)
    const path = `${APPLICATIONS_DIR}/acme-corp-${row.id}/${JOB_DESCRIPTION_FILE}`
    const absolute = join(box.workspace, APPLICATIONS_DIR, `acme-corp-${row.id}`, JOB_DESCRIPTION_FILE)
    expect(view).toEqual({ kind: 'job_description', path, absolute_path: absolute, exists: true, original_name: null })
    expect(new Uint8Array(readFileSync(absolute))).toEqual(bytes)
    expect(filesUnder(join(box.workspace, APPLICATIONS_DIR))).toEqual([`acme-corp-${row.id}`, join(`acme-corp-${row.id}`, JOB_DESCRIPTION_FILE)])
    expect(db.prepare('SELECT application_id, kind, path, sha256 FROM application_documents').all())
      .toEqual([{ application_id: row.id, kind: 'job_description', path, sha256: sha256Of(bytes) }])
    expect(network).toEqual([])
  })

  test('a second job description replaces the first in the same folder, even after the company changes', () => {
    const row = create()
    attachJobDescription(db, box.workspace, row.id, pdf('first'))
    updateApplicationFields(db, row.id, { company_override: 'Globex' })
    const second = pdf('second')
    const view = attachJobDescription(db, box.workspace, row.id, second)
    expect(view.path).toBe(`${APPLICATIONS_DIR}/acme-corp-${row.id}/${JOB_DESCRIPTION_FILE}`)
    expect(new Uint8Array(readFileSync(view.absolute_path!))).toEqual(second)
    expect(filesUnder(join(box.workspace, APPLICATIONS_DIR))).toEqual([`acme-corp-${row.id}`, join(`acme-corp-${row.id}`, JOB_DESCRIPTION_FILE)])
    expect(db.prepare('SELECT sha256 FROM application_documents').all()).toEqual([{ sha256: sha256Of(second) }])
  })

  test('keeps the picked file name without its folders, and an application with no company gets applications/application-<id>/', () => {
    const row = createManualApplication(db, { status: 'saved' }).application
    const view = attachJobDescription(db, box.workspace, row.id, pdf(), 'C:\\Downloads\\Acme role.pdf')
    expect(view).toMatchObject({ path: `${APPLICATIONS_DIR}/application-${row.id}/${JOB_DESCRIPTION_FILE}`, original_name: 'Acme role.pdf' })
    const posting = listPostingsWithApplications(db).find((item) => item.application_id === row.id)!
    expect(posting).toMatchObject({ company: '', title: '', resolved_at: null, job_description_name: 'Acme role.pdf' })
  })

  test('a company with no ASCII letters gets the fallback folder name', () => {
    const row = create('株式会社')
    expect(attachJobDescription(db, box.workspace, row.id, pdf()).path).toBe(`${APPLICATIONS_DIR}/${FALLBACK_SLUG}-${row.id}/${JOB_DESCRIPTION_FILE}`)
  })

  test('refuses a file that is not a PDF and one over the limit, writing and recording nothing', () => {
    const row = create()
    expect(() => attachJobDescription(db, box.workspace, row.id, new TextEncoder().encode('<html>not a pdf</html>')))
      .toThrow(DocumentRejectedError)
    expect(() => attachJobDescription(db, box.workspace, row.id, new Uint8Array())).toThrow('must be a PDF')
    const tooBig = new Uint8Array(JOB_DESCRIPTION_MAX_BYTES + 1)
    tooBig.set(new TextEncoder().encode('%PDF-'))
    expect(() => attachJobDescription(db, box.workspace, row.id, tooBig)).toThrow('5 MiB')
    const atLimit = new Uint8Array(JOB_DESCRIPTION_MAX_BYTES)
    atLimit.set(new TextEncoder().encode('%PDF-'))
    expect(attachJobDescription(db, box.workspace, row.id, atLimit).exists).toBe(true)
    expect(db.prepare('SELECT COUNT(*) AS n FROM application_documents').get()).toEqual({ n: 1 })
  })

  test('refuses an unknown or deleted application', () => {
    expect(() => attachJobDescription(db, box.workspace, 999, pdf())).toThrow('application 999 not found')
    const row = create()
    softDeleteApplication(db, row.id)
    expect(() => attachJobDescription(db, box.workspace, row.id, pdf())).toThrow(`application ${row.id} not found`)
    expect(existsSync(join(box.workspace, APPLICATIONS_DIR))).toBe(false)
  })
})

describe('document paths', () => {
  test('a stored path resolves inside applications/, and one that escapes it is refused', () => {
    expect(resolveDocumentPath(box.workspace, 'applications/acme-1/job-description.pdf'))
      .toBe(join(box.workspace, 'applications', 'acme-1', 'job-description.pdf'))
    for (const path of ['../outside.pdf', 'applications/../secret.pdf', 'applications', 'cv/resume.pdf', '/etc/passwd',
      'applications/acme-1/../../notes.md']) {
      expect(() => resolveDocumentPath(box.workspace, path)).toThrow(DocumentPathError)
    }
  })

  test('a symlink inside applications/ that points outside it is refused', () => {
    const outside = join(box.root, 'outside')
    mkdirSync(outside)
    writeFileSync(join(outside, 'secret.pdf'), 'secret')
    mkdirSync(join(box.workspace, APPLICATIONS_DIR))
    symlinkSync(outside, join(box.workspace, APPLICATIONS_DIR, 'evil'))
    expect(() => resolveDocumentPath(box.workspace, 'applications/evil/secret.pdf')).toThrow(DocumentPathError)
  })

  test('applicationDocuments reports a file removed by hand as missing and an escaping stored path without a path', () => {
    const row = createManualApplication(db, { company: 'Acme', title: 'Engineer', status: 'saved' }).application
    const view = attachJobDescription(db, box.workspace, row.id, pdf())
    rmSync(view.absolute_path!)
    expect(applicationDocuments(db, box.workspace, row.id)).toEqual([{ ...view, exists: false }])
    db.prepare("UPDATE application_documents SET path = '../outside.pdf'").run()
    expect(applicationDocuments(db, box.workspace, row.id))
      .toEqual([{ kind: 'job_description', path: '../outside.pdf', absolute_path: null, exists: false, original_name: null }])
  })
})

describe('postings to read', () => {
  test('lists live applications whose manual posting is unresolved, with the URL or the job description path', () => {
    const withPdf = createManualApplication(db, { company: 'Acme', title: 'Engineer', status: 'applied' }).application
    const document = attachJobDescription(db, box.workspace, withPdf.id, pdf())
    const withUrl = createManualApplication(db, { company: 'Globex', title: 'Analyst', url: 'https://globex.example.com/jobs/2', status: 'saved' }).application
    const resolved = createManualApplication(db, { company: 'Initech', title: 'Designer', status: 'saved' }).application
    db.prepare('UPDATE postings SET resolved_at = ? WHERE id = ?').run('2026-12-01T00:00:00.000Z', resolved.posting_id)
    const untitled = createManualApplication(db, { company: 'Hanso', title: '', status: 'saved' }).application
    db.prepare('UPDATE postings SET resolved_at = ? WHERE id = ?').run('2026-12-01T00:00:00.000Z', untitled.posting_id)
    const unnamed = createManualApplication(db, { company: '', title: 'Pilot', status: 'saved' }).application
    db.prepare('UPDATE postings SET resolved_at = ? WHERE id = ?').run('2026-12-01T00:00:00.000Z', unnamed.posting_id)
    const deleted = createManualApplication(db, { company: 'Umbrella', title: 'Chemist', status: 'saved' }).application
    softDeleteApplication(db, deleted.id)
    upsertPosting(db, { source: 'freehire', url: 'https://hooli.example.com/jobs/3', title: 'Engineer', company: 'Hooli' })

    const expected = [
      { application_id: withPdf.id, company: 'Acme', title: 'Engineer', url: null, job_description_path: document.absolute_path },
      { application_id: withUrl.id, company: 'Globex', title: 'Analyst', url: 'https://globex.example.com/jobs/2', job_description_path: null },
      { application_id: untitled.id, company: 'Hanso', title: '', url: null, job_description_path: null },
      { application_id: unnamed.id, company: '', title: 'Pilot', url: null, job_description_path: null },
    ]
    expect(postingsToRead(db, box.workspace)).toEqual(expected)
    const status = onboardingStatus(db, box.home, box.workspace)
    expect(status.postings_to_read).toEqual(expected)

    const text = serverInstructions(status)!
    expect(text).toContain(`#${withPdf.id} Acme, Engineer (${document.absolute_path})`)
    expect(text).toContain(`#${withUrl.id} Globex, Analyst (https://globex.example.com/jobs/2)`)
    expect(text).toContain('resolve_posting')
  })

  test('a posting with no company or title yet is named as not read in the instructions, never blank', () => {
    const row = createManualApplication(db, { url: 'https://boards.example.com/acme/jobs/3', status: 'saved' }).application
    const text = serverInstructions(onboardingStatus(db, box.home, box.workspace))!
    expect(text).toContain(`#${row.id} company and title not read yet (https://boards.example.com/acme/jobs/3)`)
    expect(text).not.toContain(`#${row.id} ,`)
  })

  test('no postings to read add no instructions to a filled profile', () => {
    const status = onboardingStatus(db, box.home, box.workspace)
    expect(status.postings_to_read).toEqual([])
    expect(serverInstructions({ ...status, profile_empty: false, pending_imports: [] })).toBeUndefined()
  })
})

describe('MCP', () => {
  const fetchCalls: string[] = []
  const toolFetch: FetchLike = async (url) => {
    fetchCalls.push(url)
    throw new Error(`unexpected fetch ${url}`)
  }
  const lookup: LookupLike = async (hostname) => {
    fetchCalls.push(`lookup ${hostname}`)
    throw new Error(`unexpected lookup ${hostname}`)
  }

  const connect = async () => {
    const permissions = join(box.home, 'permissions.toml')
    writeFileSync(permissions, readFileSync(permissions, 'utf8').replace('track = false', 'track = true'))
    const jobduck = createServer({ home: box.home, workspace: box.workspace, db, fetch: toolFetch, lookup, sleep: async () => {} })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'jobduck-test', version: '0.0.0' })
    await Promise.all([jobduck.server.connect(serverTransport), client.connect(clientTransport)])
    const data = async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, Json>> => {
      const result = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { text: string }[] }
      if (result.isError) throw new Error(`${name} failed: ${result.content[0]?.text}`)
      return JSON.parse(result.content[0]!.text) as Record<string, Json>
    }
    return { data, instructions: client.getInstructions(), close: async () => { await client.close(); await jobduck.close() } }
  }

  beforeEach(() => { fetchCalls.length = 0 })

  test('get_application and find_application return each document with its absolute path', async () => {
    const row = createManualApplication(db, { company: 'Acme', title: 'Engineer', url: 'https://acme.example.com/jobs/1', status: 'applied' }).application
    const document = attachJobDescription(db, box.workspace, row.id, pdf())
    const mcp = await connect()
    const expected = [{ kind: 'job_description', path: document.path, absolute_path: document.absolute_path, exists: true, original_name: null }]
    expect((await mcp.data('get_application', { id: row.id })).documents).toEqual(expected)
    expect((await mcp.data('find_application', { url: 'https://acme.example.com/jobs/1' })).documents).toEqual(expected)
    expect((await mcp.data('find_application', { company: 'acme' })).documents).toEqual(expected)
    await mcp.close()
  })

  test('a URL-less posting is listed with company and title, and resolve_posting fills it from the agent text without fetching', async () => {
    const row = createManualApplication(db, { company: 'Acme', title: 'Data Engineer', status: 'applied' }).application
    const document = attachJobDescription(db, box.workspace, row.id, pdf())
    const mcp = await connect()
    expect(mcp.instructions).toContain(`#${row.id} Acme, Data Engineer (${document.absolute_path})`)
    expect((await mcp.data('get_onboarding_status')).postings_to_read).toEqual([
      { application_id: row.id, company: 'Acme', title: 'Data Engineer', url: null, job_description_path: document.absolute_path },
    ])
    expect((await mcp.data('list_applications')).applications).toMatchObject([{ id: row.id, company: 'Acme', title: 'Data Engineer', url: null }])
    expect((await mcp.data('get_application', { id: row.id })).application).toMatchObject({ url: null })

    const text = 'Data Engineer at Acme. Location: Toronto, ON, Canada. This is a fully remote role. The salary range for '
      + 'this position is CA$110,000 - CA$135,000 per year. Acme builds data tools for example.com customers.'
    const resolved = await mcp.data('resolve_posting', { application_id: row.id, text })
    expect(resolved.resolution).toMatchObject({ fetched: [] })
    expect(resolved.posting).toMatchObject({ url: null, work_mode: 'remote', pay_min: 110000, pay_max: 135000, currency: 'CAD' })
    expect(getApplicationWithPosting(db, row.id)!.posting_id).toBe(row.posting_id)
    expect(getPosting(db, row.posting_id)!.resolved_at).not.toBeNull()
    expect((await mcp.data('get_onboarding_status')).postings_to_read).toEqual([])
    expect(fetchCalls).toEqual([])
    await mcp.close()
  })

  test('resolve_posting on a URL-less posting with no text fetches nothing', async () => {
    const row = createManualApplication(db, { company: 'Acme', title: 'Data Engineer', status: 'saved' }).application
    const mcp = await connect()
    const resolved = await mcp.data('resolve_posting', { application_id: row.id })
    expect(resolved.resolution).toMatchObject({ fetched: [], next: 'agent_fill' })
    expect(fetchCalls).toEqual([])
    await mcp.close()
  })

  const DESCRIPTION = 'Data Engineer at Acme. Location: Toronto, ON, Canada. This is a fully remote role. The salary range '
    + 'for this position is CA$110,000 - CA$135,000 per year. Acme builds data tools for example.com customers.'
  const identity = [
    { field: 'title', value: 'Data Engineer', quote: 'Data Engineer at Acme' },
    { field: 'company', value: 'Acme', quote: 'Data Engineer at Acme' },
  ]

  test('resolve_posting lists an empty company and title as missing, then fills them from quoted fields', async () => {
    const row = createManualApplication(db, { status: 'saved' }).application
    attachJobDescription(db, box.workspace, row.id, pdf())
    const mcp = await connect()
    const first = await mcp.data('resolve_posting', { application_id: row.id, text: DESCRIPTION })
    expect(first.resolution).toMatchObject({ next: 'agent_fill' })
    expect(first.resolution.missing).toEqual(expect.arrayContaining(['title', 'company']))
    expect(getApplicationWithPosting(db, row.id)).toMatchObject({ company: '', title: '' })

    const second = await mcp.data('resolve_posting', { application_id: row.id, text: DESCRIPTION, fields: identity })
    expect(second.resolution.missing).not.toContain('title')
    expect(second.resolution.missing).not.toContain('company')
    expect(second.resolution.rejected).toEqual([])
    expect(getApplicationWithPosting(db, row.id)).toMatchObject({ company: 'Acme', title: 'Data Engineer' })
    expect(fetchCalls).toEqual([])
    await mcp.close()
  })

  test('resolve_posting never replaces a company or title already set', async () => {
    const row = createManualApplication(db, { company: 'Globex', title: 'Analyst', status: 'saved' }).application
    const mcp = await connect()
    const resolved = await mcp.data('resolve_posting', { application_id: row.id, text: DESCRIPTION, fields: identity })
    expect((resolved.resolution.rejected as { reason: string }[]).map((item) => item.reason))
      .toEqual(['title is already set by an earlier layer', 'company is already set by an earlier layer'])
    expect(resolved.resolution.missing).not.toContain('title')
    expect(getApplicationWithPosting(db, row.id)).toMatchObject({ company: 'Globex', title: 'Analyst' })
    await mcp.close()
  })
})
