import {
  type Entry, type FactPart, type ResolvedPart, type ResumeHeader, type ResumeJSON, type Section, type SkillPart, type SkillText, factBullet,
} from '../../../src/engine/cv/resume'
import { hashFor } from './routing'
import { SKILL_LEVEL_LABELS } from './skills'

export type { BulletSource, ResumeJSON, Section } from '../../../src/engine/cv/resume'

export type CvKind = 'original' | 'tailored' | 'backfilled' | 'current' | 'uploaded'

export interface CvSummary {
  id: number
  kind: CvKind
  label: string | null
  posting_id: number | null
  parent_id: number | null
  file_path: string | null
  created_at: string
  part_count?: number
}

interface StoredPartRefs {
  position: number
  block_version: number | null
  fact_revision_id: number | null
  skill_revision_id: number | null
}

/** A CV part as GET /api/cvs/:id returns it: its stored references and the content one of them resolves to. */
export type CvPartView = StoredPartRefs & ResolvedPart

export interface CvFileView {
  path: string
  sha256: string
  absolute_path: string
  exists: boolean
  unchanged: boolean
}

export interface CvDetail {
  cv: CvSummary
  parts: CvPartView[]
  resume: ResumeJSON
  file: CvFileView | null
}

export interface BulletUsed {
  revisionId: number
  source: string
  text: string
}

export interface SkillUsed extends SkillText {
  revisionId: number
}

const KIND_LABELS: Record<CvKind, string> = {
  original: 'Original', tailored: 'Tailored', backfilled: 'Backfilled', current: 'Current', uploaded: 'Uploaded',
}

const SECTION_TITLES: Record<string, string> = {
  experience: 'Professional Experience',
  volunteer: 'Volunteer Experience',
  teaching: 'Teaching Experience',
  projects: 'Projects',
  skills: 'Technical Skills',
  technical_skills: 'Technical Skills',
  soft_skills: 'Skills',
  education: 'Education',
  honours_awards: 'Honours & Awards',
  achievements: 'Achievements',
  interests: 'Interests',
  organizations: 'Organizations',
  causes: 'Causes',
  certifications: 'Certifications',
  languages: 'Languages',
  references: 'References',
}

export const cvKindLabel = (kind: CvKind) => KIND_LABELS[kind] ?? kind

export const cvTitle = (cv: Pick<CvSummary, 'id' | 'label'>) => cv.label?.trim() || `CV ${cv.id}`

export const sectionTitle = (type: string) =>
  SECTION_TITLES[type] ?? type.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())

export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

export function contactLine({ contact }: ResumeHeader): string {
  return [contact.email, contact.phone, contact.city, contact.linkedin, contact.github, contact.website]
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
    .join(' | ')
}

export const PROFILE_FACTS_HREF = hashFor({ view: 'profile', section: 'facts' })

/** An experience entry no accepted fact gave a bullet: the screen says so, the printed CV shows its title and dates only. */
export const lacksBullets = (section: Pick<Section, 'type'>, entry: Pick<Entry, 'bullets'>) =>
  section.type === 'experience' && entry.bullets.length === 0

export const printTitle = (resume: ResumeJSON) => (resume.header.name.trim() ? `${resume.header.name.trim()} - Resume` : 'Resume')

const isFactPart = (part: CvPartView): part is CvPartView & FactPart => 'fact' in part
const isSkillPart = (part: CvPartView): part is CvPartView & SkillPart => 'skill' in part

/** The fact revisions a CV used, in CV order, each with the bullet it became. */
export function bulletsUsed(parts: CvPartView[]): BulletUsed[] {
  return parts.filter(isFactPart).map((part) => ({
    revisionId: part.fact_revision_id,
    source: [part.fact.company ?? 'No company', part.fact.project].filter(Boolean).join(' · '),
    text: factBullet(part.fact),
  }))
}

/** The skill revisions a CV used, in CV order. */
export function skillsUsed(parts: CvPartView[]): SkillUsed[] {
  return parts.filter(isSkillPart).map((part) => ({ revisionId: part.skill_revision_id, ...part.skill }))
}

export const skillUsedSource = (skill: Pick<SkillUsed, 'category' | 'level'>) =>
  [skill.category, skill.level ? SKILL_LEVEL_LABELS[skill.level] : null].filter(Boolean).join(' · ')
