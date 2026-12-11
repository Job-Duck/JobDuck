export const SKILL_CATEGORIES = ['Languages', 'ML & AI', 'Data', 'Cloud & Infra', 'Tools', 'Domain', 'Other'] as const
export const SKILL_SOURCES = ['profile', 'market', 'user'] as const
export const SKILL_STATUSES = ['proposed', 'accepted', 'rejected'] as const
export const SKILL_LEVELS = ['familiar', 'proficient', 'expert'] as const

export type SkillCategory = (typeof SKILL_CATEGORIES)[number]
export type SkillSource = (typeof SKILL_SOURCES)[number]
export type SkillStatus = (typeof SKILL_STATUSES)[number]
export type SkillLevel = (typeof SKILL_LEVELS)[number]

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
