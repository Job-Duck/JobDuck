import { type Entry, type FactText, type ResumeHeader, type ResumeJSON, type Section, factBullet } from '../../../src/engine/cv/resume'
import { hashFor } from './routing'

export type { ResumeJSON, Section } from '../../../src/engine/cv/resume'

export type CvKind = 'original' | 'tailored' | 'backfilled'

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

export interface CvPartView {
  position: number
  block: string
  block_version: number | null
  fact_revision_id: number | null
  fact?: FactText
}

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

const KIND_LABELS: Record<CvKind, string> = { original: 'Original', tailored: 'Tailored', backfilled: 'Backfilled' }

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

/** The fact revisions a CV used, in CV order, each with the bullet it became. */
export function bulletsUsed(parts: CvPartView[]): BulletUsed[] {
  return parts.flatMap((part) => (part.fact && part.fact_revision_id !== null
    ? [{
      revisionId: part.fact_revision_id,
      source: [part.fact.company ?? 'No company', part.fact.project].filter(Boolean).join(' · '),
      text: factBullet(part.fact),
    }]
    : []))
}
