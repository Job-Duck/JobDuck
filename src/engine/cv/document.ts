import { z } from 'zod'
import { RESUME_SCHEMA_VERSION, type ResumeJSON } from './resume'

export const RESUME_SECTION_TYPES = [
  'experience', 'volunteer', 'teaching', 'projects', 'skills', 'technical_skills', 'soft_skills', 'education',
  'honours_awards', 'achievements', 'interests', 'organizations', 'causes', 'certifications', 'languages', 'references',
] as const

export const CV_DOCUMENT_LIMITS = {
  shortText: 300,
  longText: 3000,
  sections: 30,
  entries: 60,
  bullets: 40,
  items: 100,
} as const

const Short = z.string().max(CV_DOCUMENT_LIMITS.shortText)
const Long = z.string().max(CV_DOCUMENT_LIMITS.longText)
const OptionalShort = Short.nullable().optional()

const BulletSourceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('fact'),
    fact_id: z.number().int().positive(),
    revision: z.number().int().positive(),
    project: Short,
    edited: z.literal(true).optional(),
  }).strict(),
  z.object({ kind: z.literal('profile'), edited: z.literal(true).optional() }).strict(),
  z.object({ kind: z.literal('user') }).strict(),
])

const EntrySchema = z.object({
  title: Short,
  subtitle: OptionalShort,
  organization: Short,
  organization_context: OptionalShort,
  dates: Short,
  location: OptionalShort,
  bullets: z.array(Long).max(CV_DOCUMENT_LIMITS.bullets),
  bullet_sources: z.array(BulletSourceSchema).max(CV_DOCUMENT_LIMITS.bullets).optional(),
}).strict().refine((entry) => entry.bullet_sources === undefined || entry.bullet_sources.length === entry.bullets.length, {
  message: 'bullet_sources must have one source per bullet', path: ['bullet_sources'],
})

const SkillGroupSchema = z.object({ label: Short, items: Long }).strict()

const EducationEntrySchema = z.object({
  degree: Short,
  school: Short,
  dates: Short,
  gpa: OptionalShort,
  details: z.array(Long).max(CV_DOCUMENT_LIMITS.bullets).nullable().optional(),
}).strict()

const CertItemSchema = z.object({ name: Short, issuer: OptionalShort, date: OptionalShort }).strict()
const LanguageItemSchema = z.object({ language: Short, proficiency: Short }).strict()

const ReferenceEntrySchema = z.object({
  name: Short, title: OptionalShort, organization: OptionalShort, contact: OptionalShort,
}).strict()

const SectionSchema = z.object({
  type: z.enum(RESUME_SECTION_TYPES),
  category: Short,
  label: Short.optional(),
  entries: z.array(EntrySchema).max(CV_DOCUMENT_LIMITS.entries).optional(),
  groups: z.array(SkillGroupSchema).max(CV_DOCUMENT_LIMITS.entries).optional(),
  items: z.union([
    z.array(Long).max(CV_DOCUMENT_LIMITS.items),
    z.array(CertItemSchema).max(CV_DOCUMENT_LIMITS.items),
    z.array(LanguageItemSchema).max(CV_DOCUMENT_LIMITS.items),
  ]).optional(),
  education_entries: z.array(EducationEntrySchema).max(CV_DOCUMENT_LIMITS.entries).optional(),
  reference_entries: z.array(ReferenceEntrySchema).max(CV_DOCUMENT_LIMITS.entries).optional(),
  content: Long.optional(),
}).strict()

/** A CV document as the dashboard renders and edits it: the ResumeJSON, each bullet with its source and edited flag. */
export const CvDocumentSchema = z.object({
  schema_version: z.literal(RESUME_SCHEMA_VERSION),
  header: z.object({
    name: Short,
    title: Short,
    summary: Long,
    contact: z.object({
      email: Short,
      phone: OptionalShort,
      city: OptionalShort,
      linkedin: OptionalShort,
      github: OptionalShort,
      website: OptionalShort,
    }).strict(),
  }).strict(),
  sections: z.array(SectionSchema).max(CV_DOCUMENT_LIMITS.sections),
}).strict()

export type CvDocument = ResumeJSON

export class CvDocumentError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CvDocumentError'
  }
}

export function parseCvDocument(value: unknown): CvDocument {
  const result = CvDocumentSchema.safeParse(value)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw new CvDocumentError(issue ? `document.${issue.path.join('.')}: ${issue.message}` : 'document is not a CV document')
  }
  return result.data as CvDocument
}
