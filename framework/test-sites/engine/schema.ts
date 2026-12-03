import { z } from 'zod'
import type {
  Applicant, BoardFilter, BoardSpec, FieldKind, FieldSpec, FlowSpec, GateKind, PopupSpec, Posting, SiteConfig, SiteKind,
  StepSpec,
} from './types'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Assert<T extends true> = T

const APPLICANT_KEYS = [
  'firstName', 'lastName', 'email', 'phone', 'city', 'country', 'linkedinUrl', 'portfolioUrl', 'headline',
  'yearsExperience', 'workAuthorization', 'resumeFileName', 'skills',
] as const satisfies readonly (keyof Applicant)[]

export const FIELD_KINDS = [
  'text', 'email', 'tel', 'url', 'textarea', 'select', 'radio', 'checkbox', 'file', 'date',
] as const satisfies readonly FieldKind[]

export const GATE_KINDS = [
  'sign-in', 'create-account', 'human-check', 'email-code', 'set-password',
] as const satisfies readonly GateKind[]

export const BOARD_FILTERS = [
  'keyword', 'location', 'remote', 'employmentType', 'level', 'postedWithinDays', 'salaryMin',
] as const satisfies readonly BoardFilter[]

const id = z.string().min(1)
const flowId = z.object({ flowId: id })

export const FieldSpecSchema = z.object({
  id,
  label: z.string().min(1),
  kind: z.enum(FIELD_KINDS),
  required: z.boolean().optional(),
  options: z.array(z.string()).optional(),
  prefill: z.enum(APPLICANT_KEYS).optional(),
  accept: z.array(z.string()).optional(),
})

export const StepSpecSchema = z.object({
  id,
  title: z.string().min(1),
  kind: z.enum(['form', 'gate', 'review']),
  fields: z.array(FieldSpecSchema).optional(),
  gate: z.enum(GATE_KINDS).optional(),
  parsesResume: z.boolean().optional(),
  confirm: z.string().optional(),
})

export const FlowSpecSchema = z.object({
  id,
  steps: z.array(StepSpecSchema).min(1),
  sessionTimeoutMinutes: z.number().positive().optional(),
  accountScope: z.enum(['site', 'employer']).optional(),
})

export const PopupSpecSchema = z.object({
  id,
  title: z.string(),
  body: z.string(),
  trigger: z.enum(['on-load', 'on-scroll', 'on-view']),
  dismissLabel: z.string().min(1),
})

export const BoardSpecSchema = z.object({
  layout: z.enum(['search', 'feed']),
  signIn: z.enum(['none', 'to-search', 'to-view', 'to-apply']),
  popups: z.array(PopupSpecSchema),
  filters: z.array(z.enum(BOARD_FILTERS)),
  pageSize: z.number().int().positive().optional(),
})

export const SiteConfigSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'must be a lower-case URL slug'),
  name: z.string().min(1),
  kind: z.enum(['board', 'ats']),
  tagline: z.string(),
  mimics: z.string().min(1),
  board: BoardSpecSchema.optional(),
  flows: z.array(FlowSpecSchema),
  postings: z.array(id),
  employers: z.array(z.object({ id, name: z.string().min(1) })).optional(),
})

export const PostingSchema = z.object({
  id,
  title: z.string().min(1),
  company: z.string().min(1),
  location: z.string(),
  remote: z.boolean(),
  employmentType: z.string(),
  level: z.string(),
  salaryMin: z.number().nonnegative().optional(),
  salaryMax: z.number().nonnegative().optional(),
  postedDaysAgo: z.number().int().nonnegative(),
  description: z.string(),
  tags: z.array(z.string()),
  apply: z.discriminatedUnion('mode', [
    flowId.extend({ mode: z.literal('flow') }),
    flowId.extend({ mode: z.literal('one-click') }),
    z.object({ mode: z.literal('external'), siteId: id }),
    z.object({ mode: z.literal('unavailable') }),
  ]),
})

export type SchemaMatchesTypes = [
  Assert<Equal<z.infer<typeof FieldSpecSchema>, FieldSpec>>,
  Assert<Equal<z.infer<typeof StepSpecSchema>, StepSpec>>,
  Assert<Equal<z.infer<typeof FlowSpecSchema>, FlowSpec>>,
  Assert<Equal<z.infer<typeof PopupSpecSchema>, PopupSpec>>,
  Assert<Equal<z.infer<typeof BoardSpecSchema>, BoardSpec>>,
  Assert<Equal<z.infer<typeof SiteConfigSchema>, SiteConfig>>,
  Assert<Equal<z.infer<typeof PostingSchema>, Posting>>,
]

export type SiteValidation = { ok: true; site: SiteConfig } | { ok: false; errors: string[] }

function duplicates(ids: string[]): string[] {
  return [...new Set(ids.filter((value, index) => ids.indexOf(value) !== index))]
}

function flowErrors(flow: FlowSpec): string[] {
  const where = `flow ${flow.id}`
  const errors = duplicates(flow.steps.map((step) => step.id)).map((dup) => `${where}: duplicate step id ${dup}`)
  const fields = flow.steps.flatMap((step) => step.fields ?? [])
  errors.push(...duplicates(fields.map((field) => field.id)).map((dup) => `${where}: duplicate field id ${dup}`))
  const reviewIndexes = flow.steps.flatMap((step, index) => step.kind === 'review' ? [index] : [])
  if (reviewIndexes.length !== 1 || reviewIndexes[0] !== flow.steps.length - 1) {
    errors.push(`${where}: must end with exactly one review step`)
  }
  for (const step of flow.steps) {
    if (step.kind === 'gate' && !step.gate) errors.push(`${where}: gate step ${step.id} names no gate kind`)
  }
  for (const field of fields) {
    if ((field.kind === 'select' || field.kind === 'radio') && !field.options?.length) {
      errors.push(`${where}: field ${field.id} needs options`)
    }
  }
  return errors
}

function postingErrors(
  site: SiteConfig, postingId: string, postingsById: Readonly<Record<string, Posting>>,
  siteKinds: Readonly<Record<string, SiteKind>>,
): string[] {
  const posting = postingsById[postingId]
  if (!posting) return [`posting ${postingId} does not exist`]
  const { apply } = posting
  if (apply.mode === 'external') {
    const kind = siteKinds[apply.siteId]
    if (kind === undefined) return [`posting ${postingId} applies on unknown site ${apply.siteId}`]
    return kind === 'ats' ? [] : [`posting ${postingId} applies on ${apply.siteId}, which is not an ATS`]
  }
  if (apply.mode === 'unavailable') return []
  return site.flows.some((flow) => flow.id === apply.flowId)
    ? []
    : [`posting ${postingId} names flow ${apply.flowId}, which site ${site.id} does not define`]
}

export function validateSite(
  config: unknown,
  postingsById: Readonly<Record<string, Posting>>,
  siteKinds: Readonly<Record<string, SiteKind>>,
): SiteValidation {
  const parsed = SiteConfigSchema.safeParse(config)
  if (!parsed.success) {
    return { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'site'}: ${issue.message}`) }
  }
  const site = parsed.data
  const errors: string[] = []
  if (site.kind === 'ats' && site.board) errors.push(`ATS site ${site.id} must not have a board`)
  if (site.kind === 'board' && !site.board) errors.push(`board site ${site.id} needs a board`)
  errors.push(...duplicates(site.flows.map((flow) => flow.id)).map((dup) => `duplicate flow id ${dup}`))
  errors.push(...duplicates(site.postings).map((dup) => `duplicate posting id ${dup}`))
  errors.push(...duplicates((site.employers ?? []).map((employer) => employer.id)).map((dup) => `duplicate employer id ${dup}`))
  errors.push(...duplicates((site.board?.popups ?? []).map((popup) => popup.id)).map((dup) => `duplicate popup id ${dup}`))
  for (const flow of site.flows) errors.push(...flowErrors(flow))
  for (const postingId of new Set(site.postings)) errors.push(...postingErrors(site, postingId, postingsById, siteKinds))
  return errors.length > 0 ? { ok: false, errors } : { ok: true, site }
}
