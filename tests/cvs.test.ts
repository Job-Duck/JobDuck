import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { type Json, type Sandbox, migratedDb, sandbox } from './helpers'
import { type Db, nowIso, one, openDb } from '../src/engine/db/client'
import { dbPath } from '../src/engine/common/paths'
import { loadMigrations, migrate } from '../src/engine/db/migrate'
import { createApplication, getApplication } from '../src/engine/db/applications'
import {
  approveCv, clearBaseCv, CURRENT_PROFILE_LABEL, CvNotFound, createCv, defaultCvId, getBaseCvId, getCv, getCvDetail, listCvParts,
  listCvs, saveCvEdit, setBaseCv,
} from '../src/engine/db/cvs'
import { CvDocumentError } from '../src/engine/cv/document'
import { listBlockVersions } from '../src/engine/db/profile-block-versions'
import { putSetting, writeProfileFields } from '../src/engine/db/profile-store'
import { type FactInput, listFacts, saveFacts, updateFact } from '../src/engine/db/profile-facts'
import { upsertPosting } from '../src/engine/db/postings'
import { buildResume, type ResolvedPart, type ResumeJSON, roleIndexOfFact } from '../src/engine/cv/resume'
import { CURRENT_CV_ID, currentCvView, cvView } from '../src/engine/cv/view'
import { createServer, type JobduckServer } from '../src/mcp/server'
import { AUGMENT_SKILLS_DISABLED, CV_DISABLED, TOOL_NAMES } from '../src/mcp/tools'

const PROFILE = {
  name: '<your name>',
  email: 'you@example.com',
  location: 'Springfield',
  summary: 'Engineer who ships data systems.',
  experience: [
    { title: 'Data Engineer', company: 'Acme', location: 'Remote', start: '2021-03', end: 'present', bullets: ['Built pipelines.'] },
    { title: 'Analyst', company: 'Initech', location: '', start: '2018-01', end: '2021-02', bullets: [] },
  ],
  education: [{ degree: 'BSc Computer Science', institution: 'Example University', start: '2014', end: '2018', gpa: '' }],
  skills: ['SQL', 'Python'],
}

const fact = (index: number, overrides: Partial<FactInput> = {}): FactInput => ({
  company: index % 2 === 0 ? 'Acme' : 'Initech', role: null, project: `Project ${index}`, category: 'action',
  action: `Did thing ${index}.`, outcome: `Result ${index}.`, metrics: `${index} things`, basis: 'stated', sort_order: index,
  ...overrides,
})

const experienceOf = (resume: ResumeJSON) => resume.sections.find((section) => section.type === 'experience')!

/** The resume with its first role's first bullet reworded and a bullet added, a new name, and education first. */
function editOf(resume: ResumeJSON): ResumeJSON {
  const edited = structuredClone(resume)
  const role = experienceOf(edited).entries![0]!
  const [source] = role.bullet_sources!
  role.bullets = [`${role.bullets[0]} Reworded.`, 'A bullet I added.']
  role.bullet_sources = [{ ...source!, edited: true } as NonNullable<typeof source>, { kind: 'user' }]
  edited.header.name = '<your edited name>'
  edited.sections = [...edited.sections.filter((section) => section.type === 'education'),
    ...edited.sections.filter((section) => section.type !== 'education')]
  return edited
}

const versionsOf = (db: Db, block: string) => listBlockVersions(db).filter((version) => version.block === block)

let box: Sandbox

beforeEach(() => {
  box = sandbox()
})
afterEach(() => box.cleanup())

describe('migration 014', () => {
  const beforeCvs = () => loadMigrations().filter((migration) => migration.version < 14)

  function version13Store(): Db {
    mkdirSync(box.home, { recursive: true })
    const db = openDb(dbPath(box.home))
    migrate(db, beforeCvs())
    const now = nowIso()
    putSetting(db, 'profile.name', JSON.stringify(PROFILE.name))
    putSetting(db, 'profile.experience', JSON.stringify(PROFILE.experience))
    putSetting(db, 'profile.skills', JSON.stringify(PROFILE.skills))
    db.prepare(`INSERT INTO postings (id, source, url, url_key, title, company, created_at, updated_at)
      VALUES (1, 'manual', 'https://example.com/jobs/1', 'example.com/jobs/1', 'Engineer', 'Acme', ?, ?)`).run(now, now)
    db.prepare(`INSERT INTO applications (id, posting_id, status, created_at, updated_at)
      VALUES (1, 1, 'applied', ?, ?)`).run(now, now)
    db.prepare(`INSERT INTO profile_facts (company, project, category, action, basis, status, sort_order, created_at, updated_at)
      VALUES ('Acme', 'Pipelines', 'action', 'Built pipelines.', 'stated', 'accepted', 1, ?, ?)`).run(now, now)
    return db
  }

  test('binds existing applications to the backfilled CV, which has parts after the first open', () => {
    const db = version13Store()
    expect(migrate(db)).toEqual([14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31])
    const application = getApplication(db, 1)!
    expect(application).toMatchObject({ cv_id: 1, applied_via: null, approval: null, approved_at: null, confirmation_url: null,
      confirmation_ref: null })
    const [cv] = listCvs(db)
    expect(cv).toMatchObject({ id: 1, kind: 'backfilled', file_path: null, file_sha256: null })
    expect(cv!.part_count).toBeGreaterThan(0)
    const detail = getCvDetail(db, 1)!
    expect(detail.parts.map((part) => ('fact' in part ? 'fact' : part.block))).toEqual(['contact', 'experience', 'fact', 'skills'])
    expect(detail.resume.sections.find((section) => section.type === 'experience')!.entries![0]!.bullets)
      .toEqual(['Built pipelines.'])
    const parts = listCvParts(db, 1)
    migrate(db)
    expect(listCvParts(db, 1)).toEqual(parts)
    db.close()
  })

  test('backfills revision 1 for every existing fact', () => {
    const db = version13Store()
    migrate(db)
    expect(db.prepare('SELECT fact_id, revision, action FROM profile_fact_revisions').all())
      .toEqual([{ fact_id: 1, revision: 1, action: 'Built pipelines.' }])
    expect(listFacts(db)[0]!.revision_id).toBe(1)
    db.close()
  })

  test('a fresh store gets no CV until one is needed', () => {
    const db = migratedDb(box.home)
    expect(listCvs(db)).toEqual([])
    db.close()
  })
})

describe('the store enforces the CV rules', () => {
  let db: Db
  beforeEach(() => {
    db = migratedDb(box.home)
    writeProfileFields(db, { fields: PROFILE })
  })
  afterEach(() => db.close())

  const posting = () => upsertPosting(db, { source: 'manual', url: 'https://example.com/jobs/9', title: 'T', company: 'Acme' })

  test('applications.cv_id is NOT NULL and references cvs', () => {
    const { id } = posting()
    const now = nowIso()
    const insert = (cvId: number | null) => db.prepare(`INSERT INTO applications (posting_id, status, cv_id, created_at, updated_at)
      VALUES (?, 'applied', ?, ?, ?)`).run(id, cvId, now, now)
    expect(() => insert(null)).toThrow(/NOT NULL/)
    expect(() => insert(999)).toThrow(/FOREIGN KEY/)
  })

  test('a saved CV and its parts can be neither updated nor deleted, nor given new parts', () => {
    const { cv } = createCv(db, { kind: 'original', parts: [{ block: 'contact' }, { block: 'skills' }] })
    expect(() => db.prepare("UPDATE cvs SET label = 'x' WHERE id = ?").run(cv.id)).toThrow(/never changes/)
    expect(() => db.prepare('DELETE FROM cvs WHERE id = ?').run(cv.id)).toThrow()
    expect(() => db.prepare('UPDATE cv_parts SET block_version = 1 WHERE cv_id = ?').run(cv.id)).toThrow()
    expect(() => db.prepare('DELETE FROM cv_parts WHERE cv_id = ?').run(cv.id)).toThrow()
    expect(() => db.prepare(`INSERT INTO cv_parts (cv_id, position, block, block_version) VALUES (?, 3, 'summary', 1)`)
      .run(cv.id)).toThrow()
    expect(() => db.prepare('UPDATE profile_block_versions SET sha256 = ?').run('x')).toThrow()
    saveFacts(db, [fact(1)])
    expect(() => db.prepare('DELETE FROM profile_fact_revisions').run()).toThrow()
    expect(listCvParts(db, cv.id)).toHaveLength(2)
  })

  test('a part holds exactly one of a block version or a fact revision', () => {
    const now = nowIso()
    db.prepare("INSERT INTO cvs (id, kind, created_at) VALUES (50, 'original', ?)").run(now)
    expect(() => db.prepare(`INSERT INTO cv_parts (cv_id, position, block, block_version, fact_revision_id)
      VALUES (50, 1, 'experience', NULL, NULL)`).run()).toThrow()
    const [saved] = saveFacts(db, [fact(1)]).facts
    expect(() => db.prepare(`INSERT INTO cv_parts (cv_id, position, block, block_version, fact_revision_id)
      VALUES (50, 1, 'experience', 1, ?)`).run(saved!.revision_id)).toThrow()
  })

  test('a changed block adds a version and an unchanged write does not', () => {
    expect(versionsOf(db, 'skills').map((version) => version.version)).toEqual([1])
    writeProfileFields(db, { fields: { skills: PROFILE.skills } })
    writeProfileFields(db, { fields: { target_titles: ['Engineer'] } })
    expect(versionsOf(db, 'skills')).toHaveLength(1)
    writeProfileFields(db, { fields: { skills: ['SQL', 'Python', 'Go'] } })
    expect(versionsOf(db, 'skills').map((version) => version.version)).toEqual([1, 2])
    expect(versionsOf(db, 'contact')).toHaveLength(1)
    writeProfileFields(db, { fields: { experience: [{ ...PROFILE.experience[0]!, bullets: ['Other.'] }, PROFILE.experience[1]!] } })
    expect(versionsOf(db, 'experience')).toHaveLength(2)
    expect(versionsOf(db, 'experience')[1]!.content).toEqual({ experience: [
      { title: 'Data Engineer', company: 'Acme', location: 'Remote', start: '2021-03', end: 'present', bullets: ['Other.'] },
      { title: 'Analyst', company: 'Initech', location: '', start: '2018-01', end: '2021-02' },
    ] })
  })

  test('editing a fact keeps the old revision and a saved CV still shows the old text', () => {
    const [saved] = saveFacts(db, [fact(2)]).facts
    const { cv } = createCv(db, { kind: 'original', parts: [{ block: 'experience' }, { fact_revision_id: saved!.revision_id }] })
    const edited = updateFact(db, saved!.id, { action: 'Did a better thing.' })
    expect(edited.revision_id).not.toBe(saved!.revision_id)
    expect(updateFact(db, saved!.id, { status: 'accepted' }).revision_id).toBe(edited.revision_id)
    expect(updateFact(db, saved!.id, { action: 'Did a better thing.' }).revision_id).toBe(edited.revision_id)
    const bullets = getCvDetail(db, cv.id)!.resume.sections[0]!.entries![0]!.bullets
    expect(bullets).toEqual(['Did thing 2; Result 2 (2 things).'])
  })

  test('the same parts and file give back the saved CV', () => {
    const [saved] = saveFacts(db, [fact(2)]).facts
    const parts = [{ block: 'contact' as const }, { fact_revision_id: saved!.revision_id }]
    const first = createCv(db, { kind: 'original', parts })
    expect(first.reused).toBe(false)
    expect(createCv(db, { kind: 'original', parts: [{ block: 'contact', version: 1 }, ...parts.slice(1)] }))
      .toEqual({ cv: first.cv, reused: true })
    expect(createCv(db, { kind: 'original', parts: [...parts].reverse() }).reused).toBe(false)
    const file = { path: 'cv/acme.pdf', sha256: 'a'.repeat(64) }
    const withFile = createCv(db, { kind: 'original', parts, file })
    expect(withFile.reused).toBe(false)
    expect(createCv(db, { kind: 'original', parts, file }).cv.id).toBe(withFile.cv.id)
  })

  test('createCv refuses an unknown block version, fact revision, parent or posting', () => {
    expect(() => createCv(db, { kind: 'original', parts: [{ block: 'contact', version: 9 }] })).toThrow(/contact version 9/)
    expect(() => createCv(db, { kind: 'original', parts: [{ fact_revision_id: 99 }] })).toThrow(/fact revision 99/)
    expect(() => createCv(db, { kind: 'tailored', parentId: 7, parts: [{ block: 'contact' }] })).toThrow(/parent CV 7/)
    expect(() => createCv(db, { kind: 'tailored', postingId: 7, parts: [{ block: 'contact' }] })).toThrow(/posting 7/)
    expect(listCvs(db)).toEqual([])
  })

  test('an application without a CV gets the Current profile sealed with its accepted facts, reused while nothing changed', () => {
    const [accepted] = saveFacts(db, [fact(2)], { status: 'accepted' }).facts
    saveFacts(db, [fact(4)])
    const { id: postingId } = posting()
    const first = createApplication(db, { postingId, status: 'applied' })
    const made = listCvs(db)
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({ id: first.cv_id, kind: 'original', label: CURRENT_PROFILE_LABEL, part_count: 6 })
    expect(listCvParts(db, first.cv_id).filter((part) => part.fact_revision_id !== null).map((part) => part.fact_revision_id))
      .toEqual([accepted!.revision_id])
    createCv(db, { kind: 'original', parts: [{ block: 'contact' }] })
    expect(defaultCvId(db)).toBe(first.cv_id)
  })

  test('a fact accepted after an application bound its CV reaches the Current profile, and the bound CV never changes', () => {
    const [early] = saveFacts(db, [fact(2)], { status: 'accepted' }).facts
    const { id: postingId } = posting()
    const bound = createApplication(db, { postingId, status: 'applied' })
    const boundParts = listCvParts(db, bound.cv_id)
    const boundResume = getCvDetail(db, bound.cv_id)!.resume
    const [late] = saveFacts(db, [fact(4, { project: 'Project Later' })]).facts
    updateFact(db, late!.id, { status: 'accepted' })

    const current = currentCvView(db)
    expect(current.cv).toMatchObject({ id: CURRENT_CV_ID, kind: 'current', label: CURRENT_PROFILE_LABEL })
    expect(experienceOf(current.resume).entries![0]!.bullets).toEqual(['Did thing 2; Result 2 (2 things).', 'Did thing 4; Result 4 (4 things).'])
    expect(listCvParts(db, bound.cv_id)).toEqual(boundParts)
    expect(getCvDetail(db, bound.cv_id)!.resume).toEqual(boundResume)
    expect(getApplication(db, bound.id)!.cv_id).toBe(bound.cv_id)

    const next = defaultCvId(db)
    expect(next).not.toBe(bound.cv_id)
    expect(listCvParts(db, next).map((part) => part.fact_revision_id).filter((id) => id !== null))
      .toEqual([early!.revision_id, late!.revision_id])
    expect(listCvs(db).map((cv) => cv.id)).toEqual([next, bound.cv_id])
  })

  test('the Current profile is live, never saved, and shows each role its facts, else its own profile bullets', () => {
    const [acme] = saveFacts(db, [fact(2)], { status: 'accepted' }).facts
    const view = currentCvView(db)
    expect(listCvs(db)).toEqual([])
    const [acmeRole, initechRole] = experienceOf(view.resume).entries!
    expect(acmeRole).toMatchObject({
      organization: 'Acme', bullets: ['Did thing 2; Result 2 (2 things).'],
      bullet_sources: [{ kind: 'fact', fact_id: acme!.id, revision: 1, project: 'Project 2' }],
    })
    expect(initechRole).toMatchObject({ organization: 'Initech', bullets: [], bullet_sources: [] })

    writeProfileFields(db, { fields: { experience: [PROFILE.experience[0]!, { ...PROFILE.experience[1]!, bullets: ['Ran reports.'] }] } })
    expect(experienceOf(currentCvView(db).resume).entries![1]).toMatchObject({
      organization: 'Initech', bullets: ['Ran reports.'], bullet_sources: [{ kind: 'profile' }],
    })
    updateFact(db, acme!.id, { action: 'Did it better.' })
    expect(experienceOf(currentCvView(db).resume).entries![0]!.bullet_sources)
      .toEqual([{ kind: 'fact', fact_id: acme!.id, revision: 2, project: 'Project 2' }])
  })

  test('with no profile and no accepted fact the Current profile has no parts', () => {
    const empty = migratedDb(join(box.root, 'empty-home'))
    expect(currentCvView(empty).cv.part_count).toBe(0)
    empty.close()
  })
})

describe('an edited CV', () => {
  let db: Db
  beforeEach(() => {
    db = migratedDb(box.home)
    writeProfileFields(db, { fields: PROFILE })
  })
  afterEach(() => db.close())

  const posting = () => upsertPosting(db, { source: 'manual', url: 'https://example.com/jobs/7', title: 'T', company: 'Acme' })

  /** The resume with its Acme role's bullets reversed, the first reworded, one bullet added, a new name, and education first. */
  function reorderedEditOf(resume: ResumeJSON): ResumeJSON {
    const edited = structuredClone(resume)
    const acme = experienceOf(edited).entries![0]!
    acme.bullets = ['Reworded thing 4.', acme.bullets[0]!, 'A bullet I added.']
    const [first, second] = acme.bullet_sources!
    acme.bullet_sources = [{ ...second!, edited: true } as NonNullable<typeof second>, first!, { kind: 'user' }]
    edited.header.name = '<your edited name>'
    edited.sections = [...edited.sections.filter((section) => section.type === 'education'),
      ...edited.sections.filter((section) => section.type !== 'education')]
    return edited
  }

  test('saving an edit of the Current profile seals it first, then saves a child CV with the edited document', () => {
    const accepted = saveFacts(db, [fact(2), fact(4)], { status: 'accepted' }).facts
    const { id: postingId } = posting()
    const bound = createApplication(db, { postingId, status: 'applied' })
    const parentParts = listCvParts(db, bound.cv_id)
    const parentResume = getCvDetail(db, bound.cv_id)!.resume
    const document = reorderedEditOf(currentCvView(db).resume)

    const cv = saveCvEdit(db, 'current', { document, author: 'user' })
    expect(cv).toMatchObject({ kind: 'original', parent_id: bound.cv_id, label: CURRENT_PROFILE_LABEL, edited_by: 'user' })
    expect(getCvDetail(db, cv.id)!.resume).toEqual(document)
    expect(cvView(db, box.workspace, cv.id)!.resume).toEqual(document)
    const row = one<{ document: string; author: string }>(db.prepare('SELECT document, author FROM cv_documents WHERE cv_id = ?'), cv.id)!
    expect(JSON.parse(row.document)).toEqual(document)
    expect(row.author).toBe('user')

    const factOrder = listCvParts(db, cv.id).map((part) => part.fact_revision_id).filter((id) => id !== null)
    expect(factOrder).toEqual([accepted[1]!.revision_id, accepted[0]!.revision_id])
    expect(listCvParts(db, cv.id).map((part) => part.block))
      .toEqual(['contact', 'summary', 'education', 'experience', 'experience', 'experience', 'skills'])

    expect(listCvParts(db, bound.cv_id)).toEqual(parentParts)
    expect(getCvDetail(db, bound.cv_id)!.resume).toEqual(parentResume)
    expect(getApplication(db, bound.id)!.cv_id).toBe(bound.cv_id)
    expect(listCvs(db).find((summary) => summary.id === cv.id)).toMatchObject({ edited_by: 'user', parent_id: bound.cv_id })
    expect(listCvs(db).find((summary) => summary.id === bound.cv_id)).toMatchObject({ edited_by: null })
  })

  test('an edit of a tailored CV stays tailored for its posting, and a later createCv with the same parts never reuses it', () => {
    const { id: postingId } = posting()
    const parts = [{ block: 'contact' as const }, { block: 'skills' as const }]
    const { cv: tailored } = createCv(db, { kind: 'tailored', postingId, label: 'Acme', parts })
    const document = structuredClone(getCvDetail(db, tailored.id)!.resume)
    document.sections[0]!.groups![0]!.items = 'SQL, Python, Go'
    const edited = saveCvEdit(db, tailored.id, { document, author: 'user' })
    expect(edited).toMatchObject({ kind: 'tailored', posting_id: postingId, parent_id: tailored.id, label: 'Acme', edited_by: 'user' })
    expect(listCvParts(db, edited.id).map((part) => part.block)).toEqual(['contact', 'skills'])
    const again = createCv(db, { kind: 'tailored', postingId, label: 'Acme', parts })
    expect(again).toMatchObject({ reused: true, cv: { id: tailored.id } })
    expect(getCvDetail(db, edited.id)!.resume.sections[0]!.groups![0]!.items).toBe('SQL, Python, Go')
  })

  test('a document is append-only, and saveCvEdit refuses an unknown CV or an invalid document', () => {
    const { cv: parent } = createCv(db, { kind: 'original', parts: [{ block: 'contact' }] })
    const document = getCvDetail(db, parent.id)!.resume
    const edited = saveCvEdit(db, parent.id, { document, author: 'user' })
    expect(() => db.prepare("UPDATE cv_documents SET author = 'agent' WHERE cv_id = ?").run(edited.id)).toThrow(/never changes/)
    expect(() => db.prepare('DELETE FROM cv_documents WHERE cv_id = ?').run(edited.id)).toThrow(/never changes/)
    expect(() => saveCvEdit(db, 999, { document, author: 'user' })).toThrow(CvNotFound)
    const invalid = (change: (doc: Record<string, unknown>) => void) => {
      const doc = structuredClone(document) as unknown as Record<string, unknown>
      change(doc)
      return () => saveCvEdit(db, parent.id, { document: doc, author: 'user' })
    }
    expect(invalid((doc) => { (doc.header as Record<string, unknown>).name = 42 })).toThrow(CvDocumentError)
    expect(invalid((doc) => { (doc.header as Record<string, unknown>).name = 'x'.repeat(301) })).toThrow(/document.header.name/)
    expect(invalid((doc) => { doc.sections = [{ type: 'hobbies', category: 'Hobbies' }] })).toThrow(CvDocumentError)
    expect(invalid((doc) => { doc.extra = 'x' })).toThrow(CvDocumentError)
    expect(invalid((doc) => {
      doc.sections = [{ type: 'experience', category: 'Experience', entries: [{
        title: 'T', organization: 'O', dates: '', bullets: ['a', 'b'], bullet_sources: [{ kind: 'user' }],
      }] }]
    })).toThrow(/bullet_sources/)
    expect(listCvs(db).map((cv) => cv.id)).toEqual([edited.id, parent.id])
  })
})

describe('an agent edit', () => {
  let db: Db
  let base: number
  beforeEach(() => {
    db = migratedDb(box.home)
    writeProfileFields(db, { fields: PROFILE })
    saveFacts(db, [fact(2), fact(4), fact(6)], { status: 'accepted' })
    base = setBaseCv(db, 'current').id
  })
  afterEach(() => db.close())

  const baseResume = () => structuredClone(getCvDetail(db, base)!.resume)
  const acmeOf = (resume: ResumeJSON) => experienceOf(resume).entries![0]!
  const agentSaves = (document: ResumeJSON, postingId?: number) => saveCvEdit(db, base, { document, author: 'agent', postingId })

  test('reorders, drops and rewords sourced bullets and the summary, tailored for a posting with the base as parent', () => {
    const { id: postingId } = upsertPosting(db, { source: 'manual', url: 'https://example.com/jobs/9', title: 'T', company: 'Acme' })
    const document = baseResume()
    const acme = acmeOf(document)
    const [first, , third] = acme.bullet_sources!
    acme.bullets = ['Did thing 6, reworded for Acme.', acme.bullets[0]!]
    acme.bullet_sources = [{ ...third!, edited: true } as NonNullable<typeof third>, first!]
    document.header.summary = 'Engineer who ships data pipelines for retail.'
    const cv = agentSaves(document, postingId)
    expect(cv).toMatchObject({ kind: 'tailored', posting_id: postingId, parent_id: base, edited_by: 'agent', approved_at: null })
    expect(getCvDetail(db, cv.id)!.resume).toEqual(document)
  })

  test('refuses a bullet with source user or no source, an extra use of a fact or profile bullet, and any other change', () => {
    const refused = (change: (document: ResumeJSON) => void) => {
      const document = baseResume()
      change(document)
      return () => agentSaves(document)
    }
    expect(refused((doc) => {
      acmeOf(doc).bullets.push('Led a team of 40.')
      acmeOf(doc).bullet_sources!.push({ kind: 'user' })
    })).toThrow(/without a fact or profile source/)
    expect(refused((doc) => {
      acmeOf(doc).bullets.push('Led a team of 40.')
      delete acmeOf(doc).bullet_sources
    })).toThrow(/without a fact or profile source/)
    expect(refused((doc) => {
      acmeOf(doc).bullets.push('Did thing 2 twice.')
      acmeOf(doc).bullet_sources!.push(acmeOf(doc).bullet_sources![0]!)
    })).toThrow(/adds a claim/)
    expect(refused((doc) => {
      acmeOf(doc).bullets.push('Did a thing the profile never said.')
      acmeOf(doc).bullet_sources!.push({ kind: 'profile' })
    })).toThrow(/adds a claim/)
    expect(refused((doc) => {
      acmeOf(doc).bullet_sources![0] = { kind: 'fact', fact_id: 999, revision: 1, project: 'Invented' }
    })).toThrow(/adds a claim/)
    expect(refused((doc) => { doc.header.title = 'Principal Engineer' })).toThrow(/summary but not/)
    expect(refused((doc) => { acmeOf(doc).title = 'Head of Data' })).toThrow(/add or change an entry/)
    expect(refused((doc) => {
      doc.sections.find((section) => section.type === 'skills')!.groups![0]!.items = 'SQL, Python, Rust'
    })).toThrow(/never add or change/)
    expect(listCvs(db).map((cv) => cv.id)).toEqual([base])
  })

  test('the user may still add a bullet of their own, and an agent may keep it unchanged but not reword it', () => {
    const withUserBullet = baseResume()
    acmeOf(withUserBullet).bullets.push('A bullet I added.')
    acmeOf(withUserBullet).bullet_sources!.push({ kind: 'user' })
    const userEdit = saveCvEdit(db, base, { document: withUserBullet, author: 'user' })
    const kept = structuredClone(withUserBullet)
    expect(saveCvEdit(db, userEdit.id, { document: kept, author: 'agent' })).toMatchObject({ parent_id: userEdit.id })
    acmeOf(kept).bullets[acmeOf(kept).bullets.length - 1] = 'A bullet I added, inflated.'
    expect(() => saveCvEdit(db, userEdit.id, { document: kept, author: 'agent' })).toThrow(/without a fact or profile source/)
  })
})

describe('the Base CV and approvals', () => {
  let db: Db
  beforeEach(() => {
    db = migratedDb(box.home)
    writeProfileFields(db, { fields: PROFILE })
  })
  afterEach(() => db.close())

  test('marking the Current profile seals it and marks the sealed CV; another CV replaces it; clearing leaves none', () => {
    expect(getBaseCvId(db)).toBeNull()
    const sealed = setBaseCv(db, 'current')
    expect(sealed.id).toBe(defaultCvId(db))
    expect(sealed).toMatchObject({ is_base: true, label: CURRENT_PROFILE_LABEL })
    const { cv: other } = createCv(db, { kind: 'original', label: 'Short', parts: [{ block: 'contact' }] })
    setBaseCv(db, other.id)
    expect(listCvs(db).map((cv) => [cv.id, cv.is_base])).toEqual([[other.id, true], [sealed.id, false]])
    clearBaseCv(db)
    expect(getBaseCvId(db)).toBeNull()
    expect(listCvs(db).some((cv) => cv.is_base)).toBe(false)
    expect(() => setBaseCv(db, 999)).toThrow(CvNotFound)
  })

  test('an approval is recorded once with the posting, never changes, and an edit after it is a new unapproved CV', () => {
    const { id: postingId } = upsertPosting(db, { source: 'manual', url: 'https://example.com/jobs/8', title: 'T', company: 'Acme' })
    const { cv } = createCv(db, { kind: 'tailored', postingId, parts: [{ block: 'contact' }, { block: 'experience' }] })
    expect(getCv(db, cv.id)!.approved_at).toBeNull()
    const approval = approveCv(db, cv.id)
    expect(approval).toEqual({ cv_id: cv.id, posting_id: postingId, approved_at: expect.any(String) })
    expect(approveCv(db, cv.id)).toEqual(approval)
    expect(getCv(db, cv.id)!.approved_at).toBe(approval.approved_at)
    expect(() => db.prepare('DELETE FROM cv_approvals').run()).toThrow(/never changes/)
    const edited = saveCvEdit(db, cv.id, { document: getCvDetail(db, cv.id)!.resume, author: 'user' })
    expect(getCv(db, edited.id)).toMatchObject({ kind: 'tailored', approved_at: null })
    expect(() => approveCv(db, 999)).toThrow(CvNotFound)
  })
})

describe('an older binary that leaves out cv_id', () => {
  let db: Db
  beforeEach(() => {
    db = migratedDb(box.home)
  })
  afterEach(() => db.close())

  let postingCount = 0
  const olderInsert = () => {
    const now = nowIso()
    postingCount += 1
    const { id } = upsertPosting(db, { source: 'manual', url: `https://example.com/jobs/old-${postingCount}`, title: 'T', company: 'Acme' })
    return one<{ id: number; cv_id: number }>(db.prepare(`INSERT INTO applications
        (posting_id, status, note, extracted, match_score, salary_asked, salary_asked_currency, created_at, updated_at)
        VALUES (?, 'saved', NULL, NULL, NULL, NULL, NULL, ?, ?)
        RETURNING id`), id, now, now)!.id
  }
  const cvOf = (applicationId: number) => getApplication(db, applicationId)!.cv_id

  test('succeeds and stays on the placeholder CV 0 when no CV exists, then gets a real CV at the next open', () => {
    writeProfileFields(db, { fields: PROFILE })
    const id = olderInsert()
    expect(cvOf(id)).toBe(0)
    db.close()
    db = openDb(dbPath(box.home))
    migrate(db)
    const bound = cvOf(id)
    expect(bound).toBeGreaterThan(0)
    expect(getCvDetail(db, bound)!.cv).toMatchObject({ kind: 'original', label: CURRENT_PROFILE_LABEL })
    expect(one<{ n: number }>(db.prepare('SELECT COUNT(*) AS n FROM applications WHERE cv_id = 0'))!.n).toBe(0)
  })

  test('binds at once to the newest original CV, else to the newest CV of any kind', () => {
    writeProfileFields(db, { fields: PROFILE })
    const tailored = createCv(db, { kind: 'tailored', parts: [{ block: 'skills' }] }).cv
    expect(cvOf(olderInsert())).toBe(tailored.id)
    const original = createCv(db, { kind: 'original', parts: [{ block: 'contact' }] }).cv
    createCv(db, { kind: 'tailored', parts: [{ block: 'summary' }] })
    expect(cvOf(olderInsert())).toBe(original.id)
  })

  test('CV 0 is sealed, has no parts, is hidden from listCvs and never reused or returned by defaultCvId', () => {
    expect(getCvDetail(db, 0)!.cv).toMatchObject({ id: 0, kind: 'backfilled', label: 'Not Recorded' })
    expect(listCvParts(db, 0)).toEqual([])
    expect(() => db.prepare(`INSERT INTO cv_parts (cv_id, position, block, block_version) VALUES (0, 1, 'contact', 1)`).run())
      .toThrow(/never changes/)
    expect(listCvs(db)).toEqual([])
    expect(createCv(db, { kind: 'original', parts: [] }).cv.id).toBeGreaterThan(0)
    expect(defaultCvId(db)).toBeGreaterThan(0)
  })
})

describe('buildResume', () => {
  test("the Human's example (contact v1, education v2, facts 3, 5, 9) builds the same ResumeJSON every time", () => {
    const db = migratedDb(box.home)
    writeProfileFields(db, { fields: PROFILE })
    writeProfileFields(db, { fields: { education: [{ ...PROFILE.education[0]!, gpa: '3.8/4.0' }] } })
    const saved = saveFacts(db, Array.from({ length: 9 }, (_, index) => fact(index + 1))).facts
    expect(saved.map((row) => row.revision_id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    const parts = [
      { block: 'contact' as const, version: 1 }, { block: 'education' as const, version: 2 },
      { fact_revision_id: 3 }, { fact_revision_id: 5 }, { fact_revision_id: 9 },
    ]
    const { cv } = createCv(db, { kind: 'original', parts })
    const first = getCvDetail(db, cv.id)!
    expect(first.resume).toEqual({
      schema_version: '1.0',
      header: {
        name: '<your name>', title: '', summary: '',
        contact: { email: 'you@example.com', phone: null, city: 'Springfield', linkedin: null, github: null, website: null },
      },
      sections: [
        {
          type: 'education', category: 'Education',
          education_entries: [{ degree: 'BSc Computer Science', school: 'Example University', dates: '2014 – 2018', gpa: '3.8/4.0' }],
        },
        {
          type: 'experience', category: 'Experience',
          entries: [{
            title: '', organization: 'Initech', dates: '', location: null,
            bullets: ['Did thing 3; Result 3 (3 things).', 'Did thing 5; Result 5 (5 things).', 'Did thing 9; Result 9 (9 things).'],
            bullet_sources: [3, 5, 9].map((id) => ({ kind: 'fact', fact_id: id, revision: 1, project: `Project ${id}` })),
          }],
        },
      ],
    })
    updateFact(db, saved[2]!.id, { action: 'Changed.' })
    writeProfileFields(db, { fields: { email: 'other@example.com' } })
    expect(getCvDetail(db, cv.id)!.resume).toEqual(first.resume)
    expect(buildResume(first.parts as ResolvedPart[])).toEqual(first.resume)
    db.close()
  })

  test('facts sit under their role, facts without a company under projects, sections in first-appearance order', () => {
    const roles = PROFILE.experience.map(({ title, company, location, start, end }) => ({ title, company, location, start, end }))
    const resume = buildResume([
      { block: 'skills', version: 1, content: { skills: ['SQL', 'Go'] } },
      { block: 'experience', version: 1, content: { experience: roles } },
      { block: 'experience', fact_revision_id: 1, fact: { fact_id: 1, revision: 1, company: 'acme', role: null, project: 'P',
        action: 'Cut costs.', outcome: null, metrics: '30%' } },
      { block: 'experience', fact_revision_id: 2, fact: { fact_id: 2, revision: 1, company: null, role: null, project: 'Side Tool',
        action: 'Built it', outcome: 'Used by 10 teams', metrics: '10 teams' } },
    ])
    expect(resume.header.title).toBe('Data Engineer')
    expect(resume.sections.map((section) => section.type)).toEqual(['skills', 'experience', 'projects'])
    expect(resume.sections[0]!.groups).toEqual([{ label: 'Skills', items: 'SQL, Go' }])
    expect(resume.sections[1]!.entries!.map((entry) => entry.bullets)).toEqual([['Cut costs (30%).'], []])
    expect(resume.sections[1]!.entries![0]).toMatchObject({ dates: '2021-03 – present', location: 'Remote' })
    expect(resume.sections[2]!.entries).toEqual([
      {
        title: 'Side Tool', organization: '', dates: '', location: null, bullets: ['Built it; Used by 10 teams.'],
        bullet_sources: [{ kind: 'fact', fact_id: 2, revision: 1, project: 'Side Tool' }],
      },
    ])
  })

  test('a fact goes under the role with its title at its company, else the first role there, and only a new company gets an entry', () => {
    const roles = [
      { title: 'Data Engineer', company: 'Acme', location: '', start: '2021', end: '', bullets: ['Own bullet.'] },
      { title: 'Analyst', company: 'Acme', location: '', start: '2019', end: '' },
    ]
    const factPart = (id: number, company: string, role: string | null): ResolvedPart => ({
      block: 'experience', fact_revision_id: id,
      fact: { fact_id: id, revision: 1, company, role, project: 'P', action: `Fact ${id}`, outcome: null, metrics: null },
    })
    const resume = buildResume([
      { block: 'experience', version: 1, content: { experience: roles } },
      factPart(1, 'Acme', 'analyst'), factPart(2, 'Acme', 'Chief Wizard'), factPart(3, 'Globex', 'Analyst'),
    ])
    expect(resume.sections[0]!.entries!.map(({ title, organization, bullets }) => [title, organization, bullets])).toEqual([
      ['Data Engineer', 'Acme', ['Fact 2.']],
      ['Analyst', 'Acme', ['Fact 1.']],
      ['Analyst', 'Globex', ['Fact 3.']],
    ])
    expect(roleIndexOfFact({ company: 'acme', role: 'Chief Wizard' }, roles)).toBe(0)
    expect(roleIndexOfFact({ company: 'Acme', role: 'ANALYST' }, roles)).toBe(1)
    expect(roleIndexOfFact({ company: 'Globex', role: null }, roles)).toBe(-1)
    expect(roleIndexOfFact({ company: null, role: 'Analyst' }, roles)).toBe(-1)
  })

  test('a role with no fact keeps its own profile bullets, marked as from the profile', () => {
    const resume = buildResume([{ block: 'experience', version: 1, content: { experience: [
      { title: 'Data Engineer', company: 'Acme', location: '', start: '', end: '', bullets: ['Own bullet.'] },
    ] } }])
    expect(resume.sections[0]!.entries![0]).toMatchObject({ bullets: ['Own bullet.'], bullet_sources: [{ kind: 'profile' }] })
  })
})

describe('MCP tools', () => {
  let jobduck: JobduckServer
  let client: Client

  beforeEach(async () => {
    jobduck = createServer({ home: box.home, workspace: box.workspace, fetch: async (input) => {
      throw new Error(`unexpected fetch ${input}`)
    }, lookup: async (host) => {
      throw new Error(`unexpected lookup ${host}`)
    }, sleep: async () => {} })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'jobduck-test', version: '0.0.0' })
    await Promise.all([jobduck.server.connect(serverTransport), client.connect(clientTransport)])
    const path = join(box.home, 'permissions.toml')
    writeFileSync(path, readFileSync(path, 'utf8').replace('track = false', 'track = true').replace('cv = false', 'cv = true'))
  })
  afterEach(async () => {
    await client.close()
    await jobduck.close()
  })

  type Result = { isError?: boolean; content: { text: string }[] }
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as Result
  async function data(name: string, args: Record<string, unknown> = {}): Promise<Record<string, Json>> {
    const result = await call(name, args)
    if (result.isError) throw new Error(`${name} failed: ${result.content[0]?.text}`)
    return JSON.parse(result.content[0]!.text)
  }
  const withDb = <T>(fn: (db: Db) => T): T => {
    const db = openDb(dbPath(box.home))
    try {
      return fn(db)
    } finally {
      db.close()
    }
  }

  const posting = { url: 'https://jobs.lever.co/acme/abc-123', title: 'Staff Engineer', company: 'Acme', status: 'applied' }

  test('create_cv hashes a workspace file, refuses one outside it, and dedups; get_cv and list_cvs read it back', async () => {
    withDb((db) => writeProfileFields(db, { fields: PROFILE }))
    const { facts } = await data('save_profile_facts', { facts: [fact(2)] }) as { facts: { revision_id: number }[] }
    mkdirSync(join(box.workspace, 'cv'))
    writeFileSync(join(box.workspace, 'cv', 'acme.pdf'), 'pdf bytes')
    writeFileSync(join(box.root, 'outside.pdf'), 'pdf bytes')
    const parts = [{ block: 'contact' }, { block: 'experience' }, { fact_revision_id: facts[0]!.revision_id }]

    for (const file_path of ['../outside.pdf', join(box.root, 'outside.pdf')]) {
      const refused = await call('create_cv', { kind: 'original', file_path, parts })
      expect(refused.isError).toBe(true)
      expect(refused.content[0]!.text).toContain('outside the workspace')
    }
    expect((await call('create_cv', { kind: 'original', file_path: 'cv/missing.pdf', parts })).isError).toBe(true)
    expect((await call('create_cv', { kind: 'backfilled', parts })).isError).toBe(true)

    const created = await data('create_cv', { kind: 'original', label: 'Acme', file_path: './cv/acme.pdf', parts })
    expect(created).toMatchObject({ reused: false, cv: { kind: 'original', label: 'Acme', file_path: 'cv/acme.pdf' } })
    expect((created.resume as { schema_version: string }).schema_version).toBe('1.0')
    const id = (created.cv as { id: number }).id
    expect(await data('create_cv', { kind: 'original', label: 'Acme', file_path: 'cv/acme.pdf', parts }))
      .toMatchObject({ reused: true, cv: { id } })

    const read = await data('get_cv', { id })
    expect(read.parts).toHaveLength(3)
    expect(read.resume).toEqual(created.resume)
    expect(read.file).toMatchObject({ path: 'cv/acme.pdf', exists: true, unchanged: true })
    expect((read.file as { sha256: string }).sha256).toMatch(/^[0-9a-f]{64}$/)
    writeFileSync(join(box.workspace, 'cv', 'acme.pdf'), 'edited')
    expect((await data('get_cv', { id })).file).toMatchObject({ unchanged: false })
    expect((await call('get_cv', { id: 999 })).isError).toBe(true)
    expect((await data('list_cvs')).cvs).toEqual([expect.objectContaining({ id, part_count: 3 })])
  })

  test('record_application falls back to a CV, and cv_id with the structured fields round-trips', async () => {
    withDb((db) => writeProfileFields(db, { fields: PROFILE }))
    const fallback = (await data('record_application', posting)).application as Record<string, Json>
    expect(fallback.cv_id).toEqual(expect.any(Number))

    const { cv } = await data('create_cv', { kind: 'tailored', parent_id: fallback.cv_id, parts: [{ block: 'skills' }] })
    const cvId = (cv as { id: number }).id
    const submission = {
      applied_via: 'lever', approval: 'ask_before_submit: user', approved_at: '2026-12-01',
      confirmation_url: 'https://jobs.lever.co/acme/abc-123/thanks', confirmation_ref: 'REF-42',
    }
    const second = (await data('record_application', {
      ...posting, url: 'https://jobs.lever.co/acme/def-456', cv_id: cvId, ...submission,
    })).application as Record<string, Json>
    expect(second).toMatchObject({ cv_id: cvId, ...submission })

    const got = await data('get_application', { id: second.id })
    expect(got.application).toMatchObject({ cv_id: cvId, ...submission })
    expect(got.cv).toMatchObject({ id: cvId, kind: 'tailored', parent_id: fallback.cv_id, part_count: 1 })
    expect((await data('find_application', { url: 'https://jobs.lever.co/acme/def-456' })).application)
      .toMatchObject({ cv_id: cvId })
    const listed = (await data('list_applications')).applications as Record<string, Json>[]
    expect(listed.map((row) => row.cv_id).sort()).toEqual([fallback.cv_id, cvId].sort())

    const updated = await data('update_application', { id: fallback.id, cv_id: cvId, applied_via: 'email', confirmation_ref: null })
    expect(updated.application).toMatchObject({ cv_id: cvId, applied_via: 'email', confirmation_ref: null })
    expect((await call('update_application', { id: fallback.id, cv_id: 999 })).isError).toBe(true)
    expect((await call('update_application', { id: fallback.id, confirmation_url: 'not a url' })).isError).toBe(true)
    expect((await call('update_application', { id: fallback.id, approved_at: 'yesterday' })).isError).toBe(true)
    expect((await call('record_application', { ...posting, url: 'https://jobs.lever.co/acme/x', cv_id: 999 })).isError).toBe(true)
  })

  test('get_cv, list_cvs and get_application read an edited CV as its edited document, each bullet with its source', async () => {
    withDb((db) => writeProfileFields(db, { fields: PROFILE }))
    const fallback = (await data('record_application', posting)).application as Record<string, Json>
    const parent = await data('get_cv', { id: fallback.cv_id })
    const document = editOf(parent.resume as unknown as ResumeJSON)
    const edited = withDb((db) => saveCvEdit(db, fallback.cv_id as number, { document, author: 'user' }))
    await data('update_application', { id: fallback.id, cv_id: edited.id })

    const read = await data('get_cv', { id: edited.id })
    expect(read.resume).toEqual(document as unknown as Json)
    expect(read.cv).toMatchObject({ id: edited.id, parent_id: fallback.cv_id, edited_by: 'user' })
    const bullets = experienceOf(read.resume as unknown as ResumeJSON).entries![0]!
    expect(bullets.bullet_sources).toEqual([{ kind: 'profile', edited: true }, { kind: 'user' }])
    expect((await data('get_cv', { id: fallback.cv_id })).resume).toEqual(parent.resume)
    expect((await data('list_cvs')).cvs).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: edited.id, edited_by: 'user' }), expect.objectContaining({ id: fallback.cv_id, edited_by: null }),
    ]))
    expect((await data('get_application', { id: fallback.id })).cv).toMatchObject({ id: edited.id, edited_by: 'user' })
  })

  test('list_profile_facts gives each fact its current revision id', async () => {
    const { facts } = await data('save_profile_facts', { facts: [fact(1)] }) as { facts: { id: number; revision_id: number }[] }
    const before = facts[0]!
    await data('update_profile_fact', { id: before.id, action: 'Did it differently.' })
    const listed = (await data('list_profile_facts')).facts as { id: number; revision_id: number }[]
    expect(listed[0]!.revision_id).toBeGreaterThan(before.revision_id)
  })

  type SkillView = { id: number; name: string; status: string; revision_id: number }
  const permissionsPath = () => join(box.home, 'permissions.toml')
  const editPermissions = (from: string, to: string) =>
    writeFileSync(permissionsPath(), readFileSync(permissionsPath(), 'utf8').replace(from, to))

  test('propose_skills, update_profile_skill and list_profile_skills feed create_cv with accepted skills only', async () => {
    withDb((db) => writeProfileFields(db, { fields: PROFILE }))
    const proposed = await data('propose_skills', { target_title: 'Data Engineer', skills: [
      { name: 'Node.js', category: 'Languages', market_share: 0.5 },
      { name: 'NodeJS', category: 'Languages', market_share: 0.5 },
      { name: 'Spark', category: 'Data', market_share: 0.7 },
    ] })
    const added = proposed.added as SkillView[]
    expect(added.map((skill) => skill.name)).toEqual(['Node.js', 'Spark'])
    expect(proposed.skipped).toEqual([{ name: 'NodeJS', key: 'nodejs', reason: 'duplicate', id: added[0]!.id }])
    expect(proposed.updated).toEqual([])

    const refused = await call('create_cv', { kind: 'tailored', parts: [{ skill_revision_id: added[1]!.revision_id }] })
    expect(refused.isError).toBe(true)
    expect(refused.content[0]!.text).toContain('only accepted skills')

    const accepted = (await data('update_profile_skill', { id: added[1]!.id, status: 'accepted', level: 'expert' })).skill as SkillView
    expect(accepted).toMatchObject({ status: 'accepted', level: 'expert' })
    expect(((await data('list_profile_skills', { status: 'proposed' })).skills as SkillView[]).map((skill) => skill.name))
      .toEqual(['Node.js'])
    const listed = (await data('list_profile_skills', { status: ['accepted'] })).skills as SkillView[]
    expect(listed.map((skill) => skill.name)).toEqual([...PROFILE.skills, 'Spark'])
    expect(listed.at(-1)!.revision_id).toBe(accepted.revision_id)
    expect(((await data('list_profile_skills')).skills as SkillView[]).length).toBe(PROFILE.skills.length + 2)

    const created = await data('create_cv', { kind: 'tailored', parts: [{ block: 'contact' }, { skill_revision_id: accepted.revision_id }] })
    expect((created.resume as { sections: unknown[] }).sections).toEqual([
      { type: 'skills', category: 'Skills', groups: [{ label: 'Data', items: 'Spark' }] },
    ])
    expect((await call('update_profile_skill', { id: 999, status: 'accepted' })).isError).toBe(true)
    expect((await call('propose_skills', { target_title: 'X', skills: [{ name: 'Go', category: 'Spells', market_share: 0.1 }] }))
      .isError).toBe(true)
  })

  test('list_profile_skills returns since and years by [apply] skill_years; propose and update take since', async () => {
    withDb((db) => writeProfileFields(db, { fields: { years_experience: 12 } }))
    const firstUsed = String(new Date().getFullYear() - 3)
    const [spark, kafka] = (await data('propose_skills', { target_title: 'Data Engineer', skills: [
      { name: 'Spark', category: 'Data', since: firstUsed }, { name: 'Kafka', category: 'Data' },
    ] })).added as SkillView[]
    expect(spark).toMatchObject({ since: firstUsed })
    expect((await data('update_profile_skill', { id: kafka!.id, since: `${firstUsed}-01` })).skill).toMatchObject({ since: `${firstUsed}-01` })
    await data('update_profile_skill', { id: kafka!.id, since: null })
    const yearsOf = async () => ((await data('list_profile_skills')).skills as (SkillView & { since: string | null; years: number | null })[])
      .map((skill) => [skill.name, skill.since, skill.years])
    expect(await yearsOf()).toEqual([['Spark', firstUsed, 3], ['Kafka', null, 12]])
    editPermissions('reapply_after_days = 90', 'reapply_after_days = 90\nskill_years = "overall"')
    expect(await yearsOf()).toEqual([['Spark', firstUsed, 12], ['Kafka', null, 12]])
    const bad = await call('update_profile_skill', { id: kafka!.id, since: '2020-13' })
    expect(bad.isError).toBe(true)
    expect(bad.content[0]!.text).toContain('YYYY or YYYY-MM')
  })

  test('propose_skills takes a skill with market_share missing or null and stores no share', async () => {
    withDb((db) => writeProfileFields(db, { fields: PROFILE }))
    const proposed = await data('propose_skills', { target_title: 'Data Engineer', skills: [
      { name: 'Kafka', category: 'Data' },
      { name: 'dbt', category: 'Tools', market_share: null },
    ] })
    expect((proposed.added as { name: string; market_share: number | null; target_title: string }[])
      .map(({ name, market_share, target_title }) => [name, market_share, target_title]))
      .toEqual([['Kafka', null, 'Data Engineer'], ['dbt', null, 'Data Engineer']])
  })

  test('propose_skills needs the cv module and [cv] augment_skills; the other skill tools need the cv module', async () => {
    const proposal = { target_title: 'Data Engineer', skills: [{ name: 'Go', category: 'Languages', market_share: 0.2 }] }
    editPermissions('augment_skills = true', 'augment_skills = false')
    const off = await call('propose_skills', proposal)
    expect(off.isError).toBe(true)
    expect(off.content[0]!.text).toBe(AUGMENT_SKILLS_DISABLED)
    expect((await data('list_profile_skills')).skills).toEqual([])

    editPermissions('augment_skills = false', 'augment_skills = true')
    const [go] = (await data('propose_skills', proposal)).added as SkillView[]

    editPermissions('cv = true', 'cv = false')
    for (const [name, args] of [['propose_skills', proposal], ['update_profile_skill', { id: go!.id, status: 'accepted' }]] as const) {
      const result = await call(name, args)
      expect(result.isError).toBe(true)
      expect(result.content[0]!.text).toBe(CV_DISABLED)
    }
    expect(((await data('list_profile_skills')).skills as SkillView[]).map((skill) => skill.status)).toEqual(['proposed'])
  })

  test('get_base_cv and list_cvs report the Base CV; get_base_cv is null without one', async () => {
    withDb((db) => writeProfileFields(db, { fields: PROFILE }))
    expect(await data('get_base_cv')).toEqual({ cv: null })
    const base = withDb((db) => setBaseCv(db, 'current'))
    const read = await data('get_base_cv')
    expect(read.cv).toMatchObject({ id: base.id, is_base: true, approved_at: null })
    expect(read.resume).toEqual((await data('get_cv', { id: base.id })).resume)
    expect(read.approval_required).toBe(false)
    expect((await data('list_cvs')).cvs).toEqual([expect.objectContaining({ id: base.id, is_base: true, approved_at: null })])
  })

  test('edit_cv saves a tailored agent CV from the base that needs approval; only the dashboard approves it', async () => {
    withDb((db) => writeProfileFields(db, { fields: PROFILE }))
    await data('save_profile_facts', { facts: [fact(2), fact(4)].map((item) => ({ ...item, status: 'accepted' })) })
    const recorded = await data('record_application', { ...posting, status: 'saved' })
    const postingId = (recorded.application as Record<string, Json>).posting_id as number
    const base = withDb((db) => setBaseCv(db, 'current'))
    const document = (await data('get_base_cv')).resume as unknown as ResumeJSON
    const acme = experienceOf(document).entries![0]!
    acme.bullets.reverse()
    acme.bullet_sources!.reverse()
    document.header.summary = 'Engineer who ships data systems for Acme.'

    const saved = await data('edit_cv', { id: base.id, document, label: 'Acme Staff Engineer', posting_id: postingId })
    const cv = saved.cv as Record<string, Json>
    expect(cv).toMatchObject({ kind: 'tailored', posting_id: postingId, parent_id: base.id, edited_by: 'agent', label: 'Acme Staff Engineer', is_base: false, approved_at: null })
    expect(saved.resume).toEqual(document as unknown as Json)
    expect((await data('get_cv', { id: cv.id })).approval_required).toBe(true)
    expect(TOOL_NAMES.filter((name) => name.includes('approve'))).toEqual([])

    const approval = withDb((db) => approveCv(db, cv.id as number))
    const approved = await data('get_cv', { id: cv.id })
    expect(approved.cv).toMatchObject({ approved_at: approval.approved_at })
    expect(approved.approval_required).toBe(false)

    const again = await data('edit_cv', { id: cv.id as number, document })
    expect((await data('get_cv', { id: (again.cv as Record<string, Json>).id })).approval_required).toBe(true)
    editPermissions('approve_tailored_cv = true', 'approve_tailored_cv = false')
    expect((await data('get_cv', { id: (again.cv as Record<string, Json>).id })).approval_required).toBe(false)
  })

  test('edit_cv refuses a bullet without a fact or profile source and needs the cv module', async () => {
    withDb((db) => writeProfileFields(db, { fields: PROFILE }))
    const base = withDb((db) => setBaseCv(db, 'current'))
    const document = (await data('get_base_cv')).resume as unknown as ResumeJSON
    experienceOf(document).entries![0]!.bullets.push('Grew revenue 10x.')
    experienceOf(document).entries![0]!.bullet_sources!.push({ kind: 'user' })
    const refused = await call('edit_cv', { id: base.id, document })
    expect(refused.isError).toBe(true)
    expect(refused.content[0]!.text).toContain('without a fact or profile source')
    editPermissions('cv = true', 'cv = false')
    const off = await call('edit_cv', { id: base.id, document: (await data('get_base_cv')).resume })
    expect(off.content[0]!.text).toBe(CV_DISABLED)
    expect((await data('list_cvs')).cvs).toEqual([expect.objectContaining({ id: base.id })])
  })
})
