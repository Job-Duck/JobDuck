import type {
  BlockContents, ContactBlock, EducationRecord, ExperienceRole, ProfileBlock,
} from '../profile/profile-blocks'
import type { SkillCategory, SkillLevel } from '../profile/profile-skill-schema'

export const RESUME_SCHEMA_VERSION = '1.0'

export interface ContactInfo {
  email: string
  phone?: string | null
  city?: string | null
  linkedin?: string | null
  github?: string | null
  website?: string | null
}

export interface ResumeHeader {
  name: string
  title: string
  summary: string
  contact: ContactInfo
}

export interface Entry {
  title: string
  subtitle?: string | null
  organization: string
  organization_context?: string | null
  dates: string
  location?: string | null
  bullets: string[]
}

export interface SkillGroup {
  label: string
  items: string
}

export interface EducationEntry {
  degree: string
  school: string
  dates: string
  gpa?: string | null
  details?: string[] | null
}

export interface CertItem {
  name: string
  issuer?: string | null
  date?: string | null
}

export interface LanguageItem {
  language: string
  proficiency: string
}

export interface ReferenceEntry {
  name: string
  title?: string | null
  organization?: string | null
  contact?: string | null
}

export interface Section {
  type: string
  category: string
  entries?: Entry[]
  groups?: SkillGroup[]
  items?: string[] | CertItem[] | LanguageItem[]
  education_entries?: EducationEntry[]
  reference_entries?: ReferenceEntry[]
  label?: string
  content?: string
}

export interface ResumeJSON {
  schema_version: string
  header: ResumeHeader
  sections: Section[]
}

export interface FactText {
  company: string | null
  role: string | null
  project: string
  action: string
  outcome: string | null
  metrics: string | null
}

export type BlockPart = { [B in ProfileBlock]: { block: B; version: number; content: BlockContents[B] } }[ProfileBlock]
export interface FactPart {
  block: 'experience'
  fact_revision_id: number
  fact: FactText
}
export interface SkillText {
  name: string
  category: SkillCategory
  level: SkillLevel | null
}
export interface SkillPart {
  block: 'skills'
  skill_revision_id: number
  skill: SkillText
}
/** A CV part with the content it references, in the CV's order. */
export type ResolvedPart = BlockPart | FactPart | SkillPart

const isFactPart = (part: ResolvedPart): part is FactPart => 'fact' in part
const isSkillPart = (part: ResolvedPart): part is SkillPart => 'skill' in part
const isBlockPart = (part: ResolvedPart): part is BlockPart => !isFactPart(part) && !isSkillPart(part)

const EMPTY_CONTACT: ContactBlock = {
  name: '', middle_name: '', email: '', phone: '', location: '', links: { linkedin: '', github: '', portfolio: '' },
}

const orNull = (text: string) => (text.trim() === '' ? null : text)
const same = (a: string | null, b: string | null) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()
const withoutFinalStop = (text: string) => text.trim().replace(/[.;\s]+$/, '')

export function dateRange(start: string, end: string): string {
  return [start.trim(), end.trim()].filter(Boolean).join(' – ')
}

/** One fact, one bullet: its action, then its outcome, then its metrics when the words do not already carry them. */
export function factBullet(fact: FactText): string {
  const text = [fact.action, fact.outcome ?? ''].map(withoutFinalStop).filter(Boolean).join('; ')
  const metrics = fact.metrics?.trim() ?? ''
  return metrics === '' || text.includes(metrics) ? `${text}.` : `${text} (${metrics}).`
}

function header(parts: ResolvedPart[]): ResumeHeader {
  const blocks = parts.filter(isBlockPart)
  const contact = blocks.find((part) => part.block === 'contact')?.content as ContactBlock | undefined ?? EMPTY_CONTACT
  const summary = blocks.find((part) => part.block === 'summary')?.content as BlockContents['summary'] | undefined
  const roles = blocks.find((part) => part.block === 'experience')?.content as BlockContents['experience'] | undefined
  return {
    name: contact.name,
    title: roles?.experience[0]?.title ?? '',
    summary: summary?.summary ?? '',
    contact: {
      email: contact.email,
      phone: orNull(contact.phone),
      city: orNull(contact.location),
      linkedin: orNull(contact.links.linkedin),
      github: orNull(contact.links.github),
      website: orNull(contact.links.portfolio),
    },
  }
}

const roleEntry = (role: ExperienceRole): Entry => ({
  title: role.title, organization: role.company, dates: dateRange(role.start, role.end), location: orNull(role.location), bullets: [],
})

type RoleKey = Pick<ExperienceRole, 'company' | 'title'>

/** The role a fact's bullet goes under: the first with the fact's company and, when the fact names one, its role; -1 for none. */
export const roleIndexOfFact = (fact: Pick<FactText, 'company' | 'role'>, roles: readonly RoleKey[]): number =>
  roles.findIndex((role) =>
    fact.company !== null && same(fact.company, role.company) && (fact.role === null || same(fact.role, role.title)))

function experienceSection(roles: ExperienceRole[], facts: FactText[]): Section {
  const entries = roles.map(roleEntry)
  for (const fact of facts) {
    const index = roleIndexOfFact(fact, roles)
    let entry = index >= 0 ? entries[index] : entries.slice(roles.length)
      .find((extra) => same(extra.organization, fact.company) && same(extra.title, fact.role))
    if (!entry) {
      entry = { title: fact.role ?? '', organization: fact.company ?? '', dates: '', location: null, bullets: [] }
      entries.push(entry)
    }
    entry.bullets.push(factBullet(fact))
  }
  return { type: 'experience', category: 'Experience', entries }
}

function projectsSection(facts: FactText[]): Section {
  const entries: Entry[] = []
  for (const fact of facts) {
    let entry = entries.find((project) => same(project.title, fact.project))
    if (!entry) {
      entry = { title: fact.project, organization: '', dates: '', location: null, bullets: [] }
      entries.push(entry)
    }
    entry.bullets.push(factBullet(fact))
  }
  return { type: 'projects', category: 'Projects', entries }
}

const educationSection = ({ education }: BlockContents['education']): Section => ({
  type: 'education',
  category: 'Education',
  education_entries: education.map((record: EducationRecord) => ({
    degree: record.degree, school: record.institution, dates: dateRange(record.start, record.end), gpa: orNull(record.gpa),
  })),
})

const skillsSection = ({ skills }: BlockContents['skills']): Section => ({
  type: 'skills', category: 'Skills', groups: [{ label: 'Skills', items: skills.join(', ') }],
})

function pickedSkillsSection(skills: SkillText[]): Section {
  const byCategory = new Map<string, string[]>()
  for (const skill of skills) byCategory.set(skill.category, [...byCategory.get(skill.category) ?? [], skill.name])
  return {
    type: 'skills',
    category: 'Skills',
    groups: [...byCategory].map(([label, names]) => ({ label, items: names.join(', ') })),
  }
}

/**
 * Builds the ResumeJSON of a CV from its parts: contact and summary make the header; experience, education and skills
 * become sections in the order their first part appears. Bullets sit under the experience role of the fact's company,
 * and facts with no company under projects. Skill parts, when there are any, make the skills section grouped by
 * category in part order, in place of the skills block. The same parts always build the same ResumeJSON.
 */
export function buildResume(parts: ResolvedPart[]): ResumeJSON {
  const facts = parts.filter(isFactPart).map((part) => part.fact)
  const pickedSkills = parts.filter(isSkillPart).map((part) => part.skill)
  const companyFacts = facts.filter((fact) => fact.company !== null)
  const projectFacts = facts.filter((fact) => fact.company === null)
  const roles = parts.find((part): part is Extract<BlockPart, { block: 'experience' }> =>
    !isFactPart(part) && part.block === 'experience')?.content.experience ?? []
  const sections: Section[] = []
  const placed = new Set<string>()
  const place = (key: string, section: () => Section) => {
    if (placed.has(key)) return
    placed.add(key)
    sections.push(section())
  }
  for (const part of parts) {
    if (isSkillPart(part)) {
      place('skills', () => pickedSkillsSection(pickedSkills))
      continue
    }
    if (isFactPart(part)) {
      if (part.fact.company === null) place('projects', () => projectsSection(projectFacts))
      else place('experience', () => experienceSection(roles, companyFacts))
      continue
    }
    if (part.block === 'experience') place('experience', () => experienceSection(roles, companyFacts))
    else if (part.block === 'education') place('education', () => educationSection(part.content))
    else if (part.block === 'skills') {
      place('skills', () => (pickedSkills.length > 0 ? pickedSkillsSection(pickedSkills) : skillsSection(part.content)))
    }
  }
  return { schema_version: RESUME_SCHEMA_VERSION, header: header(parts), sections }
}
