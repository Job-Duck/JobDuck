import { z } from 'zod'
import {
  isSkillSince, SKILL_CATEGORIES, SKILL_LEVELS, SKILL_SINCE_FORMAT, SKILL_STATUSES, type SkillCategory, type SkillLevel,
  type SkillSource, type SkillStatus, type SkillYearsMode, skillKey, skillYears, UNCATEGORIZED_SKILL,
} from '../profile/profile-skill-schema'
import { formatIssues } from '../common/zod'
import { type Db, nowIso, one, transaction } from './client'

export const MAX_SKILL_NAME_LENGTH = 100
export const MAX_TARGET_TITLE_LENGTH = 200
export const MAX_SKILLS_PER_PROPOSAL = 200

/** The settings row migration 016 leaves for the first open to split the profile's skills list into rows. */
export const SKILL_IMPORT_PENDING_KEY = 'profile_skills.import_pending'

export interface ProfileSkill {
  id: number
  name: string
  key: string
  category: SkillCategory
  source: SkillSource
  status: SkillStatus
  level: SkillLevel | null
  market_share: number | null
  target_title: string | null
  /** When the user first used the skill, YYYY or YYYY-MM; null when unknown. */
  since: string | null
  evidence_fact_ids: number[]
  sort_order: number
  /** The id of the skill's current revision in profile_skill_revisions, which a CV part references. */
  revision_id: number
  created_at: string
  updated_at: string
}

interface SkillRow extends Omit<ProfileSkill, 'evidence_fact_ids'> {
  evidence_fact_ids: string
}

export interface SkillRevision {
  id: number
  skill_id: number
  revision: number
  name: string
  category: SkillCategory
  level: SkillLevel | null
}

const SkillSince = z.string().trim()
  .refine(isSkillSince, `must be a year or a year and month (${SKILL_SINCE_FORMAT}), such as 2019 or 2019-06`)

const SkillName = z.string().trim().min(1, 'is required').max(MAX_SKILL_NAME_LENGTH)
  .refine((name) => skillKey(name) !== '', 'needs at least one letter or digit')

export const ProposedSkillSchema = z.object({
  name: SkillName,
  category: z.enum(SKILL_CATEGORIES),
  market_share: z.number().min(0).max(1).nullable().default(null),
  since: SkillSince.nullable().default(null),
})

export const SkillProposalSchema = z.object({
  target_title: z.string().trim().min(1, 'is required').max(MAX_TARGET_TITLE_LENGTH),
  skills: z.array(ProposedSkillSchema).min(1).max(MAX_SKILLS_PER_PROPOSAL),
})

export const SkillPatchSchema = z.object({
  name: SkillName.optional(),
  category: z.enum(SKILL_CATEGORIES).optional(),
  level: z.enum(SKILL_LEVELS).nullable().optional(),
  status: z.enum(SKILL_STATUSES).optional(),
  since: SkillSince.nullable().optional(),
})

export const NewUserSkillSchema = z.object({
  name: SkillName,
  category: z.enum(SKILL_CATEGORIES).default(UNCATEGORIZED_SKILL),
  level: z.enum(SKILL_LEVELS).nullable().default(null),
  since: SkillSince.nullable().default(null),
}).strict()

export type SkillProposal = z.input<typeof SkillProposalSchema>
export type NewUserSkill = z.input<typeof NewUserSkillSchema>
export type SkillPatch = z.input<typeof SkillPatchSchema>

export type SkipReason = 'accepted' | 'rejected' | 'duplicate'

export interface SkippedSkill {
  name: string
  key: string
  reason: SkipReason
  id: number | null
}

export interface ProposalResult {
  added: ProfileSkill[]
  updated: ProfileSkill[]
  skipped: SkippedSkill[]
}

export interface SkillFilter {
  status?: SkillStatus | SkillStatus[]
}

export class SkillKeyConflict extends Error {
  constructor(readonly key: string, readonly owner: number) {
    super(`a skill with the same name (key ${key}) already exists as skill ${owner}`)
  }
}

const REVISED_COLUMNS = ['name', 'category', 'level'] as const

const SELECT_SKILL = `SELECT s.*, (SELECT r.id FROM profile_skill_revisions r WHERE r.skill_id = s.id
    ORDER BY r.revision DESC LIMIT 1) AS revision_id FROM profile_skills s`

function parseIds(value: string): number[] {
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.filter((item): item is number => Number.isInteger(item)) : []
  } catch {
    return []
  }
}

const toSkill = (row: SkillRow): ProfileSkill => ({ ...row, evidence_fact_ids: parseIds(row.evidence_fact_ids) })

const findRow = (db: Db, id: number) => one<SkillRow>(db.prepare(`${SELECT_SKILL} WHERE s.id = ?`), id)
const findByKey = (db: Db, key: string) => one<SkillRow>(db.prepare(`${SELECT_SKILL} WHERE s.key = ?`), key)

function parse<T extends z.ZodType>(schema: T, input: unknown, label: string): z.output<T> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) throw new Error(`${label}: ${formatIssues(parsed.error)}`)
  return parsed.data
}

/** Appends a revision when the skill's name, category or level differ from its latest revision. */
function reviseSkill(db: Db, id: number): SkillRow {
  const changed = one<{ id: number }>(db.prepare(`SELECT s.id FROM profile_skills s
      LEFT JOIN profile_skill_revisions r ON r.skill_id = s.id
        AND r.revision = (SELECT MAX(revision) FROM profile_skill_revisions WHERE skill_id = s.id)
      WHERE s.id = ? AND (r.id IS NULL OR ${REVISED_COLUMNS.map((column) => `r.${column} IS NOT s.${column}`).join(' OR ')})`), id)
  if (changed) {
    db.prepare(`INSERT INTO profile_skill_revisions (skill_id, revision, ${REVISED_COLUMNS.join(', ')}, created_at)
        SELECT s.id, COALESCE((SELECT MAX(revision) FROM profile_skill_revisions WHERE skill_id = s.id), 0) + 1,
          ${REVISED_COLUMNS.map((column) => `s.${column}`).join(', ')}, ?
        FROM profile_skills s WHERE s.id = ?`).run(nowIso(), id)
  }
  const row = findRow(db, id)
  if (!row) throw new Error(`skill ${id} not found`)
  return row
}

interface NewSkill {
  name: string
  category: SkillCategory
  level: SkillLevel | null
  source: SkillSource
  status: SkillStatus
  market_share: number | null
  target_title: string | null
  since: string | null
}

function insertSkill(db: Db, skill: NewSkill): SkillRow {
  const now = nowIso()
  const sortOrder = one<{ next: number }>(db.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS next FROM profile_skills'))!.next
  const inserted = one<{ id: number }>(db.prepare(`INSERT INTO profile_skills
      (name, key, category, level, source, status, market_share, target_title, since, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      RETURNING id`), skill.name, skillKey(skill.name), skill.category, skill.level, skill.source, skill.status,
  skill.market_share, skill.target_title, skill.since, sortOrder, now, now)
  if (!inserted) throw new Error('saving the skill returned no row')
  return reviseSkill(db, inserted.id)
}

export function getSkill(db: Db, id: number): ProfileSkill | undefined {
  const row = findRow(db, id)
  return row ? toSkill(row) : undefined
}

export function getSkillRevision(db: Db, id: number): (SkillRevision & { status: SkillStatus }) | undefined {
  return one(db.prepare(`SELECT r.id, r.skill_id, r.revision, r.name, r.category, r.level, s.status
      FROM profile_skill_revisions r JOIN profile_skills s ON s.id = r.skill_id WHERE r.id = ?`), id)
}

export function listSkills(db: Db, filter: SkillFilter = {}): ProfileSkill[] {
  const statuses = filter.status === undefined ? undefined
    : parse(z.array(z.enum(SKILL_STATUSES)), Array.isArray(filter.status) ? filter.status : [filter.status], 'status')
  const where = statuses ? `WHERE s.status IN (${statuses.map(() => '?').join(', ')})` : ''
  return (db.prepare(`${SELECT_SKILL} ${where} ORDER BY s.sort_order, s.id`).all(...(statuses ?? [])) as SkillRow[])
    .map(toSkill)
}

/**
 * Saves skills found in the market as proposed, one per key: a key the user already accepted or rejected is skipped,
 * and a key still proposed gets the new market share and target title. A proposal with no market share, such as a
 * form's ask, never replaces a market share already stored for the key.
 */
export function proposeSkills(db: Db, proposal: SkillProposal): ProposalResult {
  const { target_title: targetTitle, skills } = parse(SkillProposalSchema, proposal, 'propose_skills')
  return transaction(db, () => {
    const result: ProposalResult = { added: [], updated: [], skipped: [] }
    const seen = new Set<string>()
    for (const skill of skills) {
      const key = skillKey(skill.name)
      if (seen.has(key)) {
        result.skipped.push({ name: skill.name, key, reason: 'duplicate', id: findByKey(db, key)?.id ?? null })
        continue
      }
      seen.add(key)
      const existing = findByKey(db, key)
      if (!existing) {
        result.added.push(toSkill(insertSkill(db, {
          name: skill.name, category: skill.category, level: null, source: 'market', status: 'proposed',
          market_share: skill.market_share, target_title: targetTitle, since: skill.since,
        })))
        continue
      }
      if (existing.status !== 'proposed') {
        result.skipped.push({ name: skill.name, key, reason: existing.status, id: existing.id })
        continue
      }
      if (skill.market_share !== null || existing.market_share === null) {
        db.prepare('UPDATE profile_skills SET market_share = ?, target_title = ?, updated_at = ? WHERE id = ?')
          .run(skill.market_share, targetTitle, nowIso(), existing.id)
      }
      if (skill.since !== null) {
        db.prepare('UPDATE profile_skills SET since = ?, updated_at = ? WHERE id = ?').run(skill.since, nowIso(), existing.id)
      }
      result.updated.push(getSkill(db, existing.id)!)
    }
    return result
  })
}

/** Changes a skill's status, name, category, level or since; a new name, category or level appends a revision. */
export function updateSkill(db: Db, id: number, patch: SkillPatch): ProfileSkill {
  const changes = parse(SkillPatchSchema, patch, `skill ${id}`)
  return transaction(db, () => {
    const current = findRow(db, id)
    if (!current) throw new Error(`skill ${id} not found`)
    const name = changes.name ?? current.name
    const key = skillKey(name)
    const owner = findByKey(db, key)
    if (owner && owner.id !== id) throw new SkillKeyConflict(key, owner.id)
    db.prepare(`UPDATE profile_skills SET name = ?, key = ?, category = ?, level = ?, status = ?, since = ?, updated_at = ?
        WHERE id = ?`).run(name, key, changes.category ?? current.category,
      changes.level === undefined ? current.level : changes.level, changes.status ?? current.status,
      changes.since === undefined ? current.since : changes.since, nowIso(), id)
    return toSkill(reviseSkill(db, id))
  })
}

/**
 * Adds each name whose key has no row yet as an accepted skill from the profile, with revision 1; a key already there,
 * in any status, is left as it is.
 */
export function acceptProfileSkillNames(db: Db, names: readonly string[]): ProfileSkill[] {
  return transaction(db, () => {
    const added: ProfileSkill[] = []
    for (const name of names) {
      const trimmed = name.trim()
      const key = skillKey(trimmed)
      if (key === '' || trimmed.length > MAX_SKILL_NAME_LENGTH || findByKey(db, key)) continue
      added.push(toSkill(insertSkill(db, {
        name: trimmed, category: UNCATEGORIZED_SKILL, level: null, source: 'profile', status: 'accepted',
        market_share: null, target_title: null, since: null,
      })))
    }
    return added
  })
}

/**
 * Saves a skill the user typed in as accepted. A key still proposed or rejected is accepted with the new name, category
 * and level; a key already accepted is refused.
 */
export function addUserSkill(db: Db, input: NewUserSkill): ProfileSkill {
  const skill = parse(NewUserSkillSchema, input, 'skill')
  return transaction(db, () => {
    const key = skillKey(skill.name)
    const existing = findByKey(db, key)
    if (existing?.status === 'accepted') throw new SkillKeyConflict(key, existing.id)
    if (existing) return updateSkill(db, existing.id, { ...skill, since: skill.since ?? existing.since, status: 'accepted' })
    return toSkill(insertSkill(db, { ...skill, source: 'user', status: 'accepted', market_share: null, target_title: null }))
  })
}

export interface SkillYearsBasis {
  mode: SkillYearsMode
  yearsExperience: number | null | undefined
  today: Date
}

export type ProfileSkillWithYears = ProfileSkill & { years: number | null }

/** Each skill with its whole years as of `today`, counted as the `[apply] skill_years` mode says. */
export const withSkillYears = (skills: readonly ProfileSkill[], basis: SkillYearsBasis): ProfileSkillWithYears[] =>
  skills.map((skill) => ({ ...skill, years: skillYears(skill.since, basis.mode, basis.yearsExperience, basis.today) }))

/**
 * Splits the profile's skills list into accepted rows with revision 1, once: only while the row migration 016 left is
 * there, which this removes in the same transaction.
 */
export function syncProfileSkills(db: Db, profileSkillNames: () => readonly string[]): void {
  transaction(db, () => {
    const pending = one(db.prepare('SELECT 1 AS ok FROM settings WHERE key = ?'), SKILL_IMPORT_PENDING_KEY)
    if (!pending) return
    acceptProfileSkillNames(db, profileSkillNames())
    db.prepare('DELETE FROM settings WHERE key = ?').run(SKILL_IMPORT_PENDING_KEY)
  })
}
