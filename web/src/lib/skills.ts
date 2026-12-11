import {
  SKILL_CATEGORIES, SKILL_LEVELS, type SkillCategory, type SkillLevel, type SkillSource, type SkillStatus, UNCATEGORIZED_SKILL,
} from '../../../src/engine/profile/profile-skill-schema'
import type { Choice } from './forms'

export { SKILL_CATEGORIES, UNCATEGORIZED_SKILL, type SkillCategory, type SkillLevel, type SkillStatus }

export const SKILLS_PATH = '/api/skills'
export const skillPath = (id: number) => `${SKILLS_PATH}/${id}`

/** A skill as GET /api/skills returns it. */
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
  sort_order: number
  revision_id: number
  updated_at: string
}

export const SKILL_LEVEL_LABELS: Readonly<Record<SkillLevel, string>> = {
  familiar: 'Familiar',
  proficient: 'Proficient',
  expert: 'Expert',
}

/** The Level picker's value for a skill with no level. */
export const NO_LEVEL = 'none'

export const LEVEL_CHOICES: readonly Choice[] = [
  [NO_LEVEL, 'No Level'],
  ...SKILL_LEVELS.map((level) => [level, SKILL_LEVEL_LABELS[level]] as const),
]

export const CATEGORY_CHOICES: readonly Choice[] = SKILL_CATEGORIES.map((category) => [category, category] as const)

export const levelValue = (level: SkillLevel | null): string => level ?? NO_LEVEL
export const levelFromValue = (value: string): SkillLevel | null =>
  ((SKILL_LEVELS as readonly string[]).includes(value) ? value as SkillLevel : null)

const PERCENT = 100

/**
 * "in 62% of Staff ML Engineer postings", "Asked by a Staff ML Engineer application" for a skill an application asked
 * about that no research counted, or null when neither is known.
 */
export function marketShareText(skill: Pick<ProfileSkill, 'market_share' | 'target_title'>): string | null {
  if (skill.market_share === null) return skill.target_title ? `Asked by a ${skill.target_title} application` : null
  const share = `${Math.round(skill.market_share * PERCENT)}%`
  return skill.target_title ? `in ${share} of ${skill.target_title} postings` : `in ${share} of postings`
}

export interface SkillGroup {
  category: SkillCategory
  skills: ProfileSkill[]
}

/** The skills with one status, grouped by category in the categories' order; proposed ones most common first. */
export function groupSkills(skills: readonly ProfileSkill[], status: SkillStatus): SkillGroup[] {
  const picked = skills.filter((skill) => skill.status === status)
  if (status === 'proposed') picked.sort((a, b) => (b.market_share ?? 0) - (a.market_share ?? 0))
  return SKILL_CATEGORIES
    .map((category) => ({ category, skills: picked.filter((skill) => skill.category === category) }))
    .filter((group) => group.skills.length > 0)
}

export const countSkills = (skills: readonly ProfileSkill[], status: SkillStatus) =>
  skills.filter((skill) => skill.status === status).length

export interface SkillEdit {
  name: string
  category: SkillCategory
  level: SkillLevel | null
}

/** Only the fields that differ from the saved skill, with the name trimmed; empty when nothing changed. */
export function skillPatch(skill: ProfileSkill, edit: SkillEdit): Partial<SkillEdit> {
  const patch: Partial<SkillEdit> = {}
  const name = edit.name.trim()
  if (name !== skill.name) patch.name = name
  if (edit.category !== skill.category) patch.category = edit.category
  if (edit.level !== skill.level) patch.level = edit.level
  return patch
}
