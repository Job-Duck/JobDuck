import { checkAgentEdit } from '../cv/agent-edit'
import { type CvDocument, parseCvDocument } from '../cv/document'
import { buildResume, type FactText, type ResolvedPart, type ResumeJSON } from '../cv/resume'
import { PROFILE_BLOCKS, type ProfileBlock } from '../profile/profile-blocks'
import { type Db, nowIso, one, transaction } from './client'
import { getPosting } from './postings'
import { getBlockVersion, latestBlockVersion } from './profile-block-versions'
import { ensureBlockVersions, putSetting, readProfile } from './profile-store'
import { getSkillRevision } from './profile-skills'

export const CV_KINDS = ['original', 'tailored', 'backfilled'] as const
export type CvKind = (typeof CV_KINDS)[number]

export const CURRENT_PROFILE_LABEL = 'Current profile'

export const CV_AUTHORS = ['user', 'agent'] as const
export type CvAuthor = (typeof CV_AUTHORS)[number]

/** The placeholder migration 015 gives an application an older binary saved without a CV, until a real one is bound. */
export const UNRECORDED_CV_ID = 0

export interface Cv {
  id: number
  kind: CvKind
  posting_id: number | null
  parent_id: number | null
  label: string | null
  file_path: string | null
  file_sha256: string | null
  created_at: string
  /** Who wrote the CV's edited document; null when the CV is exactly what its parts build. */
  edited_by: CvAuthor | null
  /** When the user approved the CV in the dashboard; null when not approved. */
  approved_at: string | null
  /** Whether the user marked the CV as the Base CV that agents tailor from. */
  is_base: boolean
}

export interface CvSummary extends Cv {
  part_count: number
}

/** A part as a caller names it: a block at a version (the latest when omitted), a fact revision or a skill revision. */
export type CvPartRef = { block: ProfileBlock; version?: number } | { fact_revision_id: number } | { skill_revision_id: number }

export interface CvPart {
  position: number
  block: ProfileBlock
  block_version: number | null
  fact_revision_id: number | null
  skill_revision_id: number | null
}

export type CvPartView = CvPart & ResolvedPart

export interface CvFile {
  path: string
  sha256: string
}

export interface CreateCvInput {
  kind: CvKind
  postingId?: number | null
  parentId?: number | null
  label?: string | null
  file?: CvFile | null
  parts: CvPartRef[]
}

export interface CreatedCv {
  cv: Cv
  reused: boolean
}

export interface CvDetail {
  cv: Cv
  parts: CvPartView[]
  /** The CV's text: its edited document when it has one, else what its parts build. */
  resume: ResumeJSON
}

export interface CvEditInput {
  document: unknown
  author: CvAuthor
  label?: string | null
  /** Makes the edit a tailored CV for this posting. */
  postingId?: number | null
}

export interface CvApproval {
  cv_id: number
  posting_id: number | null
  approved_at: string
}

export const BASE_CV_KEY = 'cv.base_id'

interface FactRevisionRow extends FactText {
  id: number
  fact_id: number
  revision: number
}

const BULLET_BLOCK = 'experience' satisfies ProfileBlock
const SKILL_BLOCK = 'skills' satisfies ProfileBlock

const CV_COLUMNS = `c.*, (SELECT d.author FROM cv_documents d WHERE d.cv_id = c.id) AS edited_by,
    (SELECT a.approved_at FROM cv_approvals a WHERE a.cv_id = c.id) AS approved_at,
    EXISTS (SELECT 1 FROM settings s WHERE s.key = '${BASE_CV_KEY}' AND s.value = CAST(c.id AS TEXT)) AS is_base`

type CvRow<T extends Cv> = Omit<T, 'is_base'> & { is_base: number }
const fromRow = <T extends Cv>(row: CvRow<T>): T => ({ ...row, is_base: row.is_base === 1 }) as T

export function getCv(db: Db, id: number): Cv | undefined {
  const row = one<CvRow<Cv>>(db.prepare(`SELECT ${CV_COLUMNS} FROM cvs c WHERE c.id = ?`), id)
  return row && fromRow(row)
}

export function listCvs(db: Db): CvSummary[] {
  return (db.prepare(`SELECT ${CV_COLUMNS}, (SELECT COUNT(*) FROM cv_parts p WHERE p.cv_id = c.id) AS part_count
      FROM cvs c WHERE c.id <> ? ORDER BY c.id DESC`).all(UNRECORDED_CV_ID) as CvRow<CvSummary>[]).map(fromRow)
}

function getCvDocument(db: Db, cvId: number): CvDocument | undefined {
  const row = one<{ document: string }>(db.prepare('SELECT document FROM cv_documents WHERE cv_id = ?'), cvId)
  return row ? JSON.parse(row.document) as CvDocument : undefined
}

export function listCvParts(db: Db, cvId: number): CvPart[] {
  return db.prepare(`SELECT position, block, block_version, fact_revision_id, skill_revision_id FROM cv_parts
      WHERE cv_id = ? ORDER BY position`).all(cvId) as CvPart[]
}

const getFactRevision = (db: Db, id: number) =>
  one<FactRevisionRow>(db.prepare(`SELECT id, fact_id, revision, company, role, project, action, outcome, metrics
      FROM profile_fact_revisions WHERE id = ?`), id)

function resolvePart(db: Db, part: CvPart): CvPartView {
  if (part.skill_revision_id !== null) {
    const revision = getSkillRevision(db, part.skill_revision_id)
    if (!revision) throw new Error(`skill revision ${part.skill_revision_id} not found`)
    const { name, category, level } = revision
    return { ...part, block: SKILL_BLOCK, skill: { name, category, level } } as CvPartView
  }
  if (part.fact_revision_id !== null) {
    const revision = getFactRevision(db, part.fact_revision_id)
    if (!revision) throw new Error(`fact revision ${part.fact_revision_id} not found`)
    const { fact_id, revision: number, company, role, project, action, outcome, metrics } = revision
    return {
      ...part, block: BULLET_BLOCK, fact: { fact_id, revision: number, company, role, project, action, outcome, metrics },
    } as CvPartView
  }
  const version = getBlockVersion(db, part.block, part.block_version ?? 0)
  if (!version) throw new Error(`${part.block} version ${part.block_version} not found`)
  return { ...part, version: version.version, content: version.content } as CvPartView
}

export function getCvDetail(db: Db, id: number): CvDetail | undefined {
  const cv = getCv(db, id)
  if (!cv) return undefined
  const parts = listCvParts(db, id).map((part) => resolvePart(db, part))
  return { cv, parts, resume: getCvDocument(db, id) ?? buildResume(parts) }
}

function toStoredPart(db: Db, ref: CvPartRef, index: number): Omit<CvPart, 'position'> {
  const label = `parts[${index}]`
  if ('skill_revision_id' in ref) {
    const revision = getSkillRevision(db, ref.skill_revision_id)
    if (!revision) throw new Error(`${label}: skill revision ${ref.skill_revision_id} not found`)
    if (revision.status !== 'accepted') {
      throw new Error(`${label}: skill ${revision.skill_id} (${revision.name}) is ${revision.status}; only accepted skills go on a CV`)
    }
    return { block: SKILL_BLOCK, block_version: null, fact_revision_id: null, skill_revision_id: ref.skill_revision_id }
  }
  if ('fact_revision_id' in ref) {
    if (!getFactRevision(db, ref.fact_revision_id)) throw new Error(`${label}: fact revision ${ref.fact_revision_id} not found`)
    return { block: BULLET_BLOCK, block_version: null, fact_revision_id: ref.fact_revision_id, skill_revision_id: null }
  }
  if (!(PROFILE_BLOCKS as readonly string[]).includes(ref.block)) {
    throw new Error(`${label}: block must be one of ${PROFILE_BLOCKS.join(', ')}, got ${JSON.stringify(ref.block)}`)
  }
  const version = ref.version === undefined ? latestBlockVersion(db, ref.block) : getBlockVersion(db, ref.block, ref.version)
  if (!version) {
    throw new Error(ref.version === undefined
      ? `${label}: the ${ref.block} block has no saved version yet; fill it in the profile first`
      : `${label}: ${ref.block} version ${ref.version} not found`)
  }
  return { block: ref.block, block_version: version.version, fact_revision_id: null, skill_revision_id: null }
}

function partKey(part: Omit<CvPart, 'position'>): string {
  if (part.skill_revision_id !== null) return `skill#${part.skill_revision_id}`
  if (part.fact_revision_id !== null) return `fact#${part.fact_revision_id}`
  return `${part.block}@${part.block_version}`
}

function findSameCv(db: Db, parts: Omit<CvPart, 'position'>[], fileSha256: string | null): Cv | undefined {
  const wanted = parts.map(partKey).join(',')
  const candidates = (db.prepare(`SELECT ${CV_COLUMNS} FROM cvs c JOIN cv_seals seal ON seal.cv_id = c.id
      WHERE c.id <> ? AND c.file_sha256 IS ? AND (SELECT COUNT(*) FROM cv_parts p WHERE p.cv_id = c.id) = ?
        AND NOT EXISTS (SELECT 1 FROM cv_documents d WHERE d.cv_id = c.id)
      ORDER BY c.id`).all(UNRECORDED_CV_ID, fileSha256, parts.length) as CvRow<Cv>[]).map(fromRow)
  return candidates.find((cv) => listCvParts(db, cv.id).map(partKey).join(',') === wanted)
}

function writeParts(db: Db, cvId: number, parts: Omit<CvPart, 'position'>[]): void {
  const insert = db.prepare(`INSERT INTO cv_parts (cv_id, position, block, block_version, fact_revision_id, skill_revision_id)
      VALUES (?, ?, ?, ?, ?, ?)`)
  parts.forEach((part, index) => insert.run(cvId, index + 1, part.block, part.block_version, part.fact_revision_id,
    part.skill_revision_id))
  db.prepare('INSERT INTO cv_seals (cv_id, sealed_at) VALUES (?, ?)').run(cvId, nowIso())
}

/**
 * Saves a CV as ordered references to block versions, fact revisions and accepted skill revisions, sealed in the same transaction so its parts
 * never change. The same parts with the same file reuse the CV already saved.
 */
export function createCv(db: Db, input: CreateCvInput): CreatedCv {
  if (!(CV_KINDS as readonly string[]).includes(input.kind)) {
    throw new Error(`kind must be one of ${CV_KINDS.join(', ')}, got ${JSON.stringify(input.kind)}`)
  }
  return transaction(db, () => {
    if (input.parentId != null && !getCv(db, input.parentId)) throw new Error(`parent CV ${input.parentId} not found`)
    if (input.postingId != null && !getPosting(db, input.postingId)) throw new Error(`posting ${input.postingId} not found`)
    const parts = input.parts.map((ref, index) => toStoredPart(db, ref, index))
    const same = findSameCv(db, parts, input.file?.sha256 ?? null)
    if (same) return { cv: same, reused: true }
    const cv = insertCv(db, input)
    writeParts(db, cv.id, parts)
    return { cv, reused: false }
  })
}

function insertCv(db: Db, input: Omit<CreateCvInput, 'parts'>): Cv {
  const row = one<Omit<Cv, 'edited_by' | 'approved_at' | 'is_base'>>(db.prepare(`INSERT INTO cvs (kind, posting_id, parent_id, label, file_path, file_sha256, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      RETURNING *`), input.kind, input.postingId ?? null, input.parentId ?? null, input.label ?? null,
  input.file?.path ?? null, input.file?.sha256 ?? null, nowIso())
  if (!row) throw new Error('saving the CV returned no row')
  return { ...row, edited_by: null, approved_at: null, is_base: false }
}

const factKey = (factId: number, revision: number) => `${factId}#${revision}`
const ENTRY_SECTIONS_WITH_ROLES = new Set(['experience', 'volunteer', 'teaching'])
const SKILL_SECTIONS = new Set(['skills', 'technical_skills', 'soft_skills'])

/**
 * The parent's parts an edited document still uses, in the document's order: contact and summary for the header, then
 * per section the block it came from and the facts and skills behind it, each part once.
 */
function partsUsedBy(parts: CvPartView[], document: CvDocument): Omit<CvPart, 'position'>[] {
  const stored = (part: CvPartView): Omit<CvPart, 'position'> => ({
    block: part.block, block_version: part.block_version, fact_revision_id: part.fact_revision_id,
    skill_revision_id: part.skill_revision_id,
  })
  const blockPart = (block: ProfileBlock) => parts.filter((part) => part.block_version !== null && part.block === block)
  const factParts = new Map(parts.flatMap((part) => ('fact' in part ? [[factKey(part.fact.fact_id, part.fact.revision), part]] : [])))
  const skillParts = parts.filter((part) => part.skill_revision_id !== null)
  const used: CvPartView[] = [...blockPart('contact'), ...blockPart('summary')]
  for (const section of document.sections) {
    const entries = section.entries ?? []
    const sources = entries.flatMap((entry) => entry.bullet_sources ?? [])
    if (ENTRY_SECTIONS_WITH_ROLES.has(section.type) || sources.some((source) => source.kind === 'profile')) {
      used.push(...blockPart('experience'))
    }
    for (const source of sources) {
      const part = source.kind === 'fact' ? factParts.get(factKey(source.fact_id, source.revision)) : undefined
      if (part) used.push(part)
    }
    if (section.type === 'education') used.push(...blockPart('education'))
    if (SKILL_SECTIONS.has(section.type)) used.push(...blockPart('skills'), ...skillParts)
  }
  return [...new Set(used)].map(stored)
}

export class CvNotFound extends Error {
  constructor(readonly id: number | string) {
    super(`CV ${id} not found`)
    this.name = 'CvNotFound'
  }
}

/**
 * Saves an edit of a CV as a new sealed CV: its parent is the CV edited (the live Current profile is sealed first through
 * createCv), its parts are the parent's parts the document still uses, and its append-only document holds the edited
 * text. With a posting the new CV is tailored for it. An agent's edit may only rework what the parent already claims
 * (see checkAgentEdit). The parent, its approval and every application bound to it stay as they were.
 */
export function saveCvEdit(db: Db, parentId: number | 'current', input: CvEditInput): Cv {
  if (!(CV_AUTHORS as readonly string[]).includes(input.author)) {
    throw new Error(`author must be one of ${CV_AUTHORS.join(', ')}, got ${JSON.stringify(input.author)}`)
  }
  const document = parseCvDocument(input.document)
  return transaction(db, () => {
    const parent = getCvDetail(db, parentId === 'current' ? defaultCvId(db) : parentId)
    if (!parent) throw new CvNotFound(parentId)
    if (input.author === 'agent') checkAgentEdit(parent.resume, document)
    if (input.postingId != null && !getPosting(db, input.postingId)) throw new Error(`posting ${input.postingId} not found`)
    const tailored = input.postingId != null || parent.cv.kind !== 'original'
    const cv = insertCv(db, {
      kind: tailored ? 'tailored' : 'original',
      postingId: input.postingId ?? parent.cv.posting_id,
      parentId: parent.cv.id,
      label: input.label ?? parent.cv.label,
    })
    writeParts(db, cv.id, partsUsedBy(parent.parts, document))
    db.prepare('INSERT INTO cv_documents (cv_id, document, author, created_at) VALUES (?, ?, ?, ?)')
      .run(cv.id, JSON.stringify(document), input.author, nowIso())
    return { ...cv, edited_by: input.author }
  })
}

export class CvNotBaseable extends Error {
  constructor(readonly id: number) {
    super(`CV ${id} has no parts to tailor from; mark a saved CV or the Current Profile as the Base CV`)
    this.name = 'CvNotBaseable'
  }
}

/** Marks the CV agents tailor from; the live Current profile is sealed first and its sealed CV is marked. */
export function setBaseCv(db: Db, id: number | 'current'): Cv {
  return transaction(db, () => {
    const cvId = id === 'current' ? defaultCvId(db) : id
    if (!getCv(db, cvId)) throw new CvNotFound(id)
    if (listCvParts(db, cvId).length === 0) throw new CvNotBaseable(cvId)
    putSetting(db, BASE_CV_KEY, String(cvId))
    return getCv(db, cvId)!
  })
}

export function clearBaseCv(db: Db): void {
  db.prepare('DELETE FROM settings WHERE key = ?').run(BASE_CV_KEY)
}

export function getBaseCvId(db: Db): number | null {
  const row = one<{ id: number }>(db.prepare(`SELECT c.id FROM settings s JOIN cvs c ON CAST(c.id AS TEXT) = s.value
      WHERE s.key = ?`), BASE_CV_KEY)
  return row?.id ?? null
}

/** Records the user's approval of a CV exactly as saved, with the posting it was tailored for; approving twice keeps the first. */
export function approveCv(db: Db, id: number): CvApproval {
  return transaction(db, () => {
    const cv = getCv(db, id)
    if (!cv) throw new CvNotFound(id)
    db.prepare('INSERT OR IGNORE INTO cv_approvals (cv_id, posting_id, approved_at) VALUES (?, ?, ?)').run(id, cv.posting_id, nowIso())
    return one<CvApproval>(db.prepare('SELECT cv_id, posting_id, approved_at FROM cv_approvals WHERE cv_id = ?'), id)!
  })
}

const sameCompany = (a: string | null, b: string) => a !== null && a.trim().toLowerCase() === b.trim().toLowerCase()

/** The latest revision of every accepted fact, grouped by company in the profile's experience order. */
function acceptedFactParts(db: Db): CvPartRef[] {
  const companies = readProfile(db).profile.experience.map((role) => role.company)
  const facts = db.prepare(`SELECT r.id, r.company FROM profile_facts f
      JOIN profile_fact_revisions r ON r.fact_id = f.id
        AND r.revision = (SELECT MAX(revision) FROM profile_fact_revisions WHERE fact_id = f.id)
      WHERE f.status = 'accepted'
      ORDER BY f.company, f.project, f.sort_order, f.id`).all() as { id: number; company: string | null }[]
  const rank = (company: string | null) => {
    const index = companies.findIndex((name) => sameCompany(company, name))
    return index === -1 ? companies.length : index
  }
  return facts.map((fact, order) => ({ fact, order }))
    .sort((a, b) => rank(a.fact.company) - rank(b.fact.company) || a.order - b.order)
    .map(({ fact }) => ({ fact_revision_id: fact.id }))
}

/** The latest version of every saved block, with accepted facts right after experience when asked for. */
function currentProfileParts(db: Db, withFacts: boolean): CvPartRef[] {
  ensureBlockVersions(db)
  return PROFILE_BLOCKS.flatMap((block): CvPartRef[] => {
    const latest = latestBlockVersion(db, block)
    const own: CvPartRef[] = latest ? [{ block, version: latest.version }] : []
    return block === BULLET_BLOCK && withFacts ? [...own, ...acceptedFactParts(db)] : own
  })
}

/** The parts of the live Current profile CV: the latest version of every block and the latest revision of every accepted fact. */
export function currentProfileDetail(db: Db): { parts: CvPartView[]; resume: ResumeJSON } {
  const parts = currentProfileParts(db, true)
    .map((ref, index) => resolvePart(db, { position: index + 1, ...toStoredPart(db, ref, index) }))
  return { parts, resume: buildResume(parts) }
}

/** The CV an application gets when none is named: the Current profile as it is now, sealed, reusing an identical saved CV. */
export function defaultCvId(db: Db): number {
  return createCv(db, { kind: 'original', label: CURRENT_PROFILE_LABEL, parts: currentProfileParts(db, true) }).cv.id
}

/**
 * Brings the CV store up to date on open: saves a version of each changed block, gives every unsealed CV (the one
 * migration 014 made for existing applications) its parts from the current blocks and accepted facts and seals it, then
 * binds every application an older binary left on the placeholder CV to the default CV.
 */
export function syncCvStore(db: Db): void {
  transaction(db, () => {
    const unsealed = db.prepare(`SELECT c.id FROM cvs c LEFT JOIN cv_seals s ON s.cv_id = c.id
        WHERE s.cv_id IS NULL ORDER BY c.id`).all() as { id: number }[]
    const parts = currentProfileParts(db, true)
    if (unsealed.length > 0) {
      const stored = parts.map((ref, index) => toStoredPart(db, ref, index))
      for (const { id } of unsealed) writeParts(db, id, stored)
    }
    rebindUnrecorded(db)
  })
}

function rebindUnrecorded(db: Db): void {
  const waiting = one(db.prepare('SELECT 1 AS ok FROM applications WHERE cv_id = ? LIMIT 1'), UNRECORDED_CV_ID)
  if (!waiting) return
  db.prepare('UPDATE applications SET cv_id = ? WHERE cv_id = ?').run(defaultCvId(db), UNRECORDED_CV_ID)
}
