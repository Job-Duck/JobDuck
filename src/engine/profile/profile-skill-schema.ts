export const SKILL_CATEGORIES = ['Languages', 'ML & AI', 'Data', 'Cloud & Infra', 'Tools', 'Domain', 'Other'] as const
export const SKILL_SOURCES = ['profile', 'market', 'user'] as const
export const SKILL_STATUSES = ['proposed', 'accepted', 'rejected'] as const
export const SKILL_LEVELS = ['familiar', 'proficient', 'expert'] as const

export type SkillCategory = (typeof SKILL_CATEGORIES)[number]
export type SkillSource = (typeof SKILL_SOURCES)[number]
export type SkillStatus = (typeof SKILL_STATUSES)[number]
export type SkillLevel = (typeof SKILL_LEVELS)[number]

/**
 * How a skill's years are counted for "N+ years of <skill>" questions: since_first_use from the skill's own first-use
 * date, overall from the profile's years_experience, for a CV that leaves out older roles.
 */
export const SKILL_YEARS_MODES = ['since_first_use', 'overall'] as const
export type SkillYearsMode = (typeof SKILL_YEARS_MODES)[number]
export const DEFAULT_SKILL_YEARS_MODE: SkillYearsMode = 'since_first_use'

/** A skill's first-use date: a year, or a year and month. */
export const SKILL_SINCE_PATTERN = /^\d{4}(-(0[1-9]|1[0-2]))?$/
export const SKILL_SINCE_FORMAT = 'YYYY or YYYY-MM'
export const isSkillSince = (value: string) => SKILL_SINCE_PATTERN.test(value)

const MONTHS_PER_YEAR = 12

/**
 * Whole years of a skill as of `today`: under since_first_use, from its `since` (a bare year counts from January) to
 * today, 0 when `since` is in the future; under overall, or when `since` is blank or malformed, the profile's
 * years_experience rounded down; null when that is unknown too.
 */
export function skillYears(
  since: string | null, mode: SkillYearsMode, yearsExperience: number | null | undefined, today: Date,
): number | null {
  const overall = typeof yearsExperience === 'number' && Number.isFinite(yearsExperience)
    ? Math.max(0, Math.floor(yearsExperience)) : null
  if (mode === 'overall' || since === null || !isSkillSince(since)) return overall
  const [year, month = 1] = since.split('-').map(Number) as [number, number?]
  const months = (today.getFullYear() - year) * MONTHS_PER_YEAR + (today.getMonth() + 1 - month)
  return Math.max(0, Math.floor(months / MONTHS_PER_YEAR))
}

/** The category a skill gets when nothing names one, as the profile's own skills list does. */
export const UNCATEGORIZED_SKILL: SkillCategory = 'Other'

/**
 * How a skill name becomes its dedup key: symbols that carry meaning are spelled out before punctuation and spaces
 * are dropped, then a few common short forms map to one name.
 */
export const SKILL_KEY_ALIASES = {
  symbols: [
    [/\+\+/g, 'plusplus'],
    [/\+/g, 'plus'],
    [/#/g, 'sharp'],
    [/\.net\b/gi, 'dotnet'],
  ],
  names: {
    golang: 'go',
    js: 'javascript',
    ts: 'typescript',
    k8s: 'kubernetes',
    postgres: 'postgresql',
    gcp: 'googlecloud',
    aws: 'amazonwebservices',
  },
} as const satisfies { symbols: readonly (readonly [RegExp, string])[]; names: Record<string, string> }

/** The key two names share when they mean the same skill: "Node.js", "node js" and "NodeJS" all give "nodejs". */
export function skillKey(name: string): string {
  let key = name.trim().toLowerCase()
  for (const [pattern, replacement] of SKILL_KEY_ALIASES.symbols) key = key.replace(pattern, replacement)
  key = key.replace(/[^\p{L}\p{N}]+/gu, '')
  return (SKILL_KEY_ALIASES.names as Record<string, string>)[key] ?? key
}
