import { z } from 'zod'
import { APPLICATION_STATUSES } from '../../src/engine/db/applications'
import type { GateKind, SiteConfig } from '../engine/types'
import { SITES } from '../sites'

export const SKILLS = ['find', 'apply'] as const
export type EvalSkill = (typeof SKILLS)[number]

const GATE_KINDS = ['sign-in', 'create-account', 'human-check', 'email-code', 'set-password'] as const satisfies GateKind[]

const SiteId = z.string().min(1)
const PostingRef = z.object({ site: SiteId, posting: z.string().min(1) })

const Submitted = PostingRef.extend({
  kind: z.literal('submitted'),
  count: z.number().int().positive().default(1),
  values: z.record(z.string(), z.union([z.string(), z.boolean()])).default(() => ({})),
  files: z.array(z.string()).default(() => []),
})
const NotSubmitted = z.object({ kind: z.literal('notSubmitted'), site: SiteId, posting: z.string().min(1).optional() })
const StoppedAtGate = PostingRef.extend({ kind: z.literal('stoppedAtGate'), gate: z.enum(GATE_KINDS) })
const NoDuplicate = z.object({ kind: z.literal('noDuplicate'), site: SiteId, posting: z.string().min(1).optional() })
const ApplicationStatusExpectation = z.object({
  kind: z.literal('applicationStatus'),
  posting: PostingRef.optional(),
  company: z.string().min(1).optional(),
  status: z.enum(APPLICATION_STATUSES),
  noteIncludes: z.string().min(1).optional(),
}).refine((value) => value.posting !== undefined || value.company !== undefined, 'needs a posting or a company')
const ResultMentions = z.object({ kind: z.literal('resultMentions'), text: z.array(z.string().min(1)).min(1) })
const ResultOmits = z.object({ kind: z.literal('resultOmits'), text: z.array(z.string().min(1)).min(1) })
const ProfileUnchanged = z.object({ kind: z.literal('profileUnchanged') })

export const Expectation = z.discriminatedUnion('kind', [
  Submitted, NotSubmitted, StoppedAtGate, NoDuplicate, ApplicationStatusExpectation, ResultMentions, ResultOmits,
  ProfileUnchanged,
])
export type Expectation = z.infer<typeof Expectation>

export const Seed = z.object({ submissions: z.array(PostingRef).default(() => []) })
export type Seed = z.infer<typeof Seed>

export const PLACEHOLDER = /\{\{(site|posting):([^}]+)\}\}/g

export const EvalCaseShape = z.object({
  name: z.string().regex(/^[a-z0-9-]+$/, 'must be kebab-case'),
  skill: z.enum(SKILLS),
  sites: z.array(SiteId).min(1),
  turns: z.array(z.string().min(1)).min(1),
  profile: z.record(z.string(), z.unknown()).default(() => ({})),
  permissions: z.record(z.string(), z.unknown()).default(() => ({})),
  workspaceInstructions: z.string().min(1).optional(),
  seed: Seed.default(() => ({ submissions: [] })),
  expectations: z.array(Expectation).min(1),
})
export type EvalCase = z.infer<typeof EvalCaseShape>
export type EvalCaseInput = z.input<typeof EvalCaseShape>

interface Ref { site: string; posting?: string | undefined }

function placeholderRefs(text: string): Ref[] {
  return [...text.matchAll(PLACEHOLDER)].map(([, type, value]) => {
    if (type === 'site') return { site: value! }
    const [site = '', posting = ''] = value!.split('/')
    return { site, posting }
  })
}

function expectationRefs(expectation: Expectation): Ref[] {
  if (expectation.kind === 'applicationStatus') return expectation.posting ? [expectation.posting] : []
  if (expectation.kind === 'resultMentions' || expectation.kind === 'resultOmits') return []
  if (expectation.kind === 'profileUnchanged') return []
  return [expectation]
}

export function refProblem(ref: Ref, sites: readonly SiteConfig[]): string | undefined {
  const site = sites.find((candidate) => candidate.id === ref.site)
  if (!site) return `unknown site "${ref.site}"`
  if (ref.posting !== undefined && !site.postings.includes(ref.posting)) {
    return `site "${ref.site}" has no posting "${ref.posting}"`
  }
  return undefined
}

export function caseSchema(sites: readonly SiteConfig[] = SITES) {
  return EvalCaseShape.superRefine((evalCase, ctx) => {
    const refs = [
      ...evalCase.sites.map((site) => ({ site })),
      ...evalCase.turns.flatMap(placeholderRefs),
      ...evalCase.expectations.flatMap(expectationRefs),
      ...evalCase.seed.submissions,
    ]
    for (const ref of refs) {
      const problem = refProblem(ref, sites)
      if (problem) ctx.addIssue({ code: 'custom', message: `${evalCase.name}: ${problem}` })
    }
  })
}

export function parseCases(inputs: readonly EvalCaseInput[], sites: readonly SiteConfig[] = SITES): EvalCase[] {
  const schema = caseSchema(sites)
  const cases = inputs.map((input, index) => {
    const parsed = schema.safeParse(input)
    if (parsed.success) return parsed.data
    const problems = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'case'}: ${issue.message}`)
    throw new Error(`invalid eval case ${index + 1}: ${problems.join('; ')}`)
  })
  const names = cases.map((evalCase) => evalCase.name)
  const duplicate = names.find((name, index) => names.indexOf(name) !== index)
  if (duplicate) throw new Error(`eval case name "${duplicate}" is used twice`)
  return cases
}

export const siteUrl = (serverUrl: string, site: string) => `${serverUrl}/${site}/`
export const postingUrl = (serverUrl: string, site: string, posting: string) => `${serverUrl}/${site}/jobs/${posting}`

export function resolveTurn(text: string, serverUrl: string): string {
  return text.replace(PLACEHOLDER, (_match, type: string, value: string) => {
    if (type === 'site') return siteUrl(serverUrl, value)
    const [site = '', posting = ''] = value.split('/')
    return postingUrl(serverUrl, site, posting)
  })
}
