import type { Profile } from './profile'

export const PROFILE_BLOCKS = ['contact', 'summary', 'experience', 'education', 'skills'] as const
export type ProfileBlock = (typeof PROFILE_BLOCKS)[number]

/** Which profile fields each versioned block holds; experience keeps its role entries without their bullets. */
export const PROFILE_BLOCK_FIELDS = {
  contact: ['name', 'middle_name', 'email', 'phone', 'location', 'links'],
  summary: ['summary'],
  experience: ['experience'],
  education: ['education'],
  skills: ['skills'],
} as const satisfies Record<ProfileBlock, readonly (keyof Profile)[]>

export interface ContactBlock {
  name: string
  middle_name: string
  email: string
  phone: string
  location: string
  links: { linkedin: string; github: string; portfolio: string }
}

export interface ExperienceRole {
  title: string
  company: string
  location: string
  start: string
  end: string
}

export interface EducationRecord {
  degree: string
  institution: string
  start: string
  end: string
  gpa: string
}

export interface BlockContents {
  contact: ContactBlock
  summary: { summary: string }
  experience: { experience: ExperienceRole[] }
  education: { education: EducationRecord[] }
  skills: { skills: string[] }
}

export type BlockContent = BlockContents[ProfileBlock]

const withoutBullets = ({ title, company, location, start, end }: Profile['experience'][number]): ExperienceRole =>
  ({ title, company, location, start, end })

function fieldsOf(profile: Profile, block: ProfileBlock): Record<string, unknown> {
  return Object.fromEntries(PROFILE_BLOCK_FIELDS[block].map((field) => [field, structuredClone(profile[field])]))
}

export function blockContents(profile: Profile): BlockContents {
  const contents = Object.fromEntries(PROFILE_BLOCKS.map((block) => [block, fieldsOf(profile, block)])) as unknown as BlockContents
  contents.experience.experience = profile.experience.map(withoutBullets)
  return contents
}

const hasText = (value: unknown): boolean => {
  if (typeof value === 'string') return value.trim() !== ''
  if (Array.isArray(value)) return value.length > 0
  if (value !== null && typeof value === 'object') return Object.values(value).some(hasText)
  return false
}

export const isEmptyBlock = (content: BlockContent): boolean => !hasText(content)
