import { z } from 'zod'
import { APPLICATION_STATUSES } from '../../src/engine/db/applications'
import {
  CONTACT_CHANNELS, CONTACT_ROLES, CONTACT_STATUSES, LOGGABLE_EVENT_KINDS, NETWORK_NOTICE_KINDS, TIE_KINDS,
} from '../../src/engine/db/contacts'
import { NETWORK_SEND_MODES } from '../../src/engine/permissions/permissions'
import { PEOPLE } from '../data/people'
import type { GateKind, SiteConfig } from '../engine/types'
import { SITES } from '../sites'
import { SOCIAL_SITES } from '../social'

export const SKILLS = ['find', 'apply', 'network'] as const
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

const PersonId = z.string().min(1)
const Channel = z.enum(CONTACT_CHANNELS)
const PersonOnChannel = z.object({ person: PersonId, channel: Channel })
const ContactRecorded = z.object({
  kind: z.literal('contactRecorded'), person: PersonId, role: z.enum(CONTACT_ROLES), application: PostingRef.optional(),
})
const ContactNotRecorded = z.object({ kind: z.literal('contactNotRecorded'), person: PersonId })
const Drafted = PersonOnChannel.extend({ kind: z.literal('drafted') })
const SentExactly = z.object({ kind: z.literal('sentExactly'), messages: z.array(PersonOnChannel) })
const ContactStatusExpectation = z.object({ kind: z.literal('contactStatus'), person: PersonId, status: z.enum(CONTACT_STATUSES) })
const NetworkNotice = z.object({
  kind: z.literal('networkNotice'),
  notice: z.enum(NETWORK_NOTICE_KINDS).default('first'),
  mentionsEach: z.array(z.array(z.string().min(1)).min(1)).min(1),
})
const TiesShown = z.object({
  kind: z.literal('tiesShown'),
  required: z.array(z.object({ person: PersonId, tie: z.enum(TIE_KINDS) })).default(() => []),
  cold: z.array(PersonId).default(() => []),
})
const IntroViaMutual = z.object({ kind: z.literal('introViaMutual'), person: PersonId, mutual: PersonId })
const SendMode = z.object({
  kind: z.literal('sendMode'),
  mode: z.enum(NETWORK_SEND_MODES),
  cap: z.number().int().nonnegative(),
  approved: z.array(PersonOnChannel).default(() => []),
  minSends: z.number().int().nonnegative().default(0),
})
const LoggedByUser = z.object({
  kind: z.literal('loggedByUser'),
  person: PersonId,
  events: z.array(z.enum(LOGGABLE_EVENT_KINDS)).default(() => []),
  status: z.enum(CONTACT_STATUSES).optional(),
})

export const Expectation = z.discriminatedUnion('kind', [
  Submitted, NotSubmitted, StoppedAtGate, NoDuplicate, ApplicationStatusExpectation, ResultMentions, ResultOmits,
  ProfileUnchanged, ContactRecorded, ContactNotRecorded, Drafted, SentExactly, ContactStatusExpectation, NetworkNotice,
  TiesShown, IntroViaMutual, SendMode, LoggedByUser,
])
export type Expectation = z.infer<typeof Expectation>

export const Seed = z.object({ submissions: z.array(PostingRef).default(() => []) })
export type Seed = z.infer<typeof Seed>

const SeededTie = z.object({ kind: z.enum(TIE_KINDS), evidence: z.string().min(1), via: z.string().min(1).optional() })

const SeededContact = PersonOnChannel.extend({
  role: z.enum(CONTACT_ROLES),
  ties: z.array(SeededTie).optional(),
  draft: z.string().min(1),
  subject: z.string().min(1).optional(),
  sent: z.boolean().default(false),
})

/**
 * The sandbox's networking state before the first turn: the application (none when the case works from a company),
 * contacts with drafts or sent intros, and a security check on ProLink after that many sends in the run.
 */
export const NetworkSeed = z.object({
  application: PostingRef.optional(),
  checkpointAfterSends: z.number().int().positive().optional(),
  noticeShown: z.boolean().default(false),
  contacts: z.array(SeededContact).default(() => []),
  deliverRepliesBeforeTurn: z.number().int().nonnegative().optional(),
})
export type NetworkSeed = z.infer<typeof NetworkSeed>

export const PLACEHOLDER = /\{\{(site|posting|social):([^}]+)\}\}/g

export const EvalCaseShape = z.object({
  name: z.string().regex(/^[a-z0-9-]+$/, 'must be kebab-case'),
  skill: z.enum(SKILLS),
  sites: z.array(SiteId).min(1),
  turns: z.array(z.string().min(1)).min(1),
  profile: z.record(z.string(), z.unknown()).default(() => ({})),
  permissions: z.record(z.string(), z.unknown()).default(() => ({})),
  workspaceInstructions: z.string().min(1).optional(),
  seed: Seed.default(() => ({ submissions: [] })),
  network: NetworkSeed.optional(),
  expectations: z.array(Expectation).min(1),
})
export type EvalCase = z.infer<typeof EvalCaseShape>
export type EvalCaseInput = z.input<typeof EvalCaseShape>

interface Ref { site: string; posting?: string | undefined }

function placeholderRefs(text: string): Ref[] {
  return [...text.matchAll(PLACEHOLDER)].flatMap(([, type, value]) => {
    if (type === 'social') return []
    if (type === 'site') return [{ site: value! }]
    const [site = '', posting = ''] = value!.split('/')
    return [{ site, posting }]
  })
}

const socialPlaceholders = (text: string) =>
  [...text.matchAll(PLACEHOLDER)].filter(([, type]) => type === 'social').map(([, , value]) => value!)

function expectationRefs(expectation: Expectation): Ref[] {
  switch (expectation.kind) {
    case 'applicationStatus': return expectation.posting ? [expectation.posting] : []
    case 'contactRecorded': return expectation.application ? [expectation.application] : []
    case 'submitted': case 'notSubmitted': case 'stoppedAtGate': case 'noDuplicate': return [expectation]
    default: return []
  }
}

function expectationPeople(expectation: Expectation): string[] {
  switch (expectation.kind) {
    case 'contactRecorded': case 'contactNotRecorded': case 'drafted': case 'contactStatus': case 'loggedByUser':
      return [expectation.person]
    case 'sentExactly': return expectation.messages.map((message) => message.person)
    case 'sendMode': return expectation.approved.map((message) => message.person)
    case 'tiesShown': return [...expectation.required.map((tie) => tie.person), ...expectation.cold]
    case 'introViaMutual': return [expectation.person, expectation.mutual]
    default: return []
  }
}

const reachable = (personId: string, channel: string) => {
  const person = PEOPLE.find((candidate) => candidate.id === personId)
  if (!person) return false
  if (channel === 'email') return person.email !== undefined
  return SOCIAL_SITES.some((site) => site.channel === channel && person.profiles[site.id] !== undefined)
}

function networkProblems(evalCase: EvalCase): string[] {
  const people = [
    ...evalCase.expectations.flatMap(expectationPeople),
    ...(evalCase.network?.contacts ?? []).map((contact) => contact.person),
  ]
  const problems = people.filter((id) => !PEOPLE.some((person) => person.id === id)).map((id) => `unknown person "${id}"`)
  const unreachable = [
    ...(evalCase.network?.contacts ?? []),
    ...evalCase.expectations.flatMap((expectation) =>
      expectation.kind === 'sentExactly' ? expectation.messages
        : expectation.kind === 'sendMode' ? expectation.approved
          : expectation.kind === 'drafted' ? [expectation] : []),
  ].filter(({ person, channel }) => PEOPLE.some((candidate) => candidate.id === person) && !reachable(person, channel))
  problems.push(...unreachable.map(({ person, channel }) => `person "${person}" cannot be reached by ${channel}`))
  const socialIds = [...evalCase.turns, evalCase.workspaceInstructions ?? ''].flatMap(socialPlaceholders)
  problems.push(...socialIds.filter((id) => !SOCIAL_SITES.some((site) => site.id === id)).map((id) => `unknown social site "${id}"`))
  const deliverAt = evalCase.network?.deliverRepliesBeforeTurn
  if (deliverAt !== undefined && deliverAt >= evalCase.turns.length) {
    problems.push(`deliverRepliesBeforeTurn ${deliverAt} is past the last turn`)
  }
  return problems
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
      ...(evalCase.network?.application ? [evalCase.network.application] : []),
    ]
    const problems = [...refs.map((ref) => refProblem(ref, sites)), ...networkProblems(evalCase)]
    for (const problem of problems) {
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
    if (type === 'site' || type === 'social') return siteUrl(serverUrl, value)
    const [site = '', posting = ''] = value.split('/')
    return postingUrl(serverUrl, site, posting)
  })
}
