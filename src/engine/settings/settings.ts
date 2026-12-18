import { readFileSync } from 'node:fs'
import { parse, stringify } from 'smol-toml'
import { z } from 'zod'
import { TEMPLATES } from '../common/assets'
import { SCHEDULE_MODES } from '../db/scheduled-runs'
import { hostDirectory } from '../common/host-directory'
import { settingsPath, writeSettingsFile } from '../common/paths'
import { checkRevision, parseOrExplain, readOr, revisionOf } from '../common/files'
import { AGREEMENT_MODES, AGREEMENTS_DEFAULT, EEO_DEFAULT, EEO_MODES } from '../profile/profile-fields'
import { DEFAULT_SKILL_YEARS_MODE, SKILL_YEARS_MODES } from '../profile/profile-skill-schema'
import {
  CV_PAGE_LIMITS, CV_SECTION_ORDER_MODES, CV_SECTIONS, type CvSection, DEFAULT_CV_SECTION_ORDER, DEFAULT_JOB_SITE_HOSTS, isCvSectionOrder,
  normalizeJobSiteHost, SETTINGS_MODES,
} from './modes'
import { type SettingFallback, lenientParse, setAt, valueAt } from './lenient-read'
import { accountSetting } from './accounts'

export { describeFallback, type SettingFallback } from './lenient-read'

/** Every released build parses `[modules]` strictly over these, so a switch outside them is written only when on. */
export const RELEASED_MODULES = ['cv', 'find', 'track', 'apply', 'interview'] as const
export const MODULES = [...RELEASED_MODULES, 'network'] as const
export type ModuleName = (typeof MODULES)[number]

const Modules = z.object(
  Object.fromEntries(MODULES.map((name) => [name, z.boolean().default(false)])) as Record<ModuleName, z.ZodDefault<z.ZodBoolean>>,
).strict()

export const AUTONOMY_MODES = ['auto', 'confirm_each', 'confirm_batch', 'auto_after_approvals'] as const
export const CONSENT_KEYS = ['arbitration', 'background_check', 'e_signature', 'marketing_opt_in'] as const
export const UPLOAD_KINDS = ['cv', 'cover_letter', 'portfolio', 'transcript'] as const
export type UploadKind = (typeof UPLOAD_KINDS)[number]
export const DOCUMENTS_DIR = 'documents'
const DEDICATED_UPLOAD_FOLDERS: Partial<Record<UploadKind, string>> = { cv: 'cv', cover_letter: 'cover-letters' }
export const UPLOAD_FOLDERS = Object.fromEntries(
  UPLOAD_KINDS.map((kind) => [kind, DEDICATED_UPLOAD_FOLDERS[kind] ?? `${DOCUMENTS_DIR}/${kind}`]),
) as Record<UploadKind, string>
export const SALARY_MODES = ['match_scaled', 'fixed', 'leave_blank'] as const

const FULL_AUTO = SETTINGS_MODES.full_auto

const Consents = z.object(
  Object.fromEntries(CONSENT_KEYS.map((key) => [key, z.boolean().default(FULL_AUTO.apply.consents[key])])) as Record<
    (typeof CONSENT_KEYS)[number], z.ZodDefault<z.ZodBoolean>
  >,
).strict()

export const SELF_ID_CHOICES = {
  gender: ['decline', 'male', 'female'],
  race: [
    'decline', 'american_indian_or_alaskan_native', 'asian', 'black_or_african_american', 'hispanic_or_latino',
    'native_hawaiian_or_other_pacific_islander', 'white', 'two_or_more_races',
  ],
  veteran_status: ['decline', 'veteran', 'not_veteran'],
  disability_status: ['decline', 'yes', 'no'],
} as const
export type SelfIdKey = keyof typeof SELF_ID_CHOICES
export const SELF_ID_KEYS = Object.keys(SELF_ID_CHOICES) as SelfIdKey[]

/** Earlier versions offered a gender the US form has no option for; it still reads, so an existing file stays valid. */
const LEGACY_GENDER_CHOICES = ['non_binary'] as const

const SelfId = z.object({
  gender: z.enum([...SELF_ID_CHOICES.gender, ...LEGACY_GENDER_CHOICES]).default('decline'),
  race: z.enum(SELF_ID_CHOICES.race).default('decline'),
  veteran_status: z.enum(SELF_ID_CHOICES.veteran_status).default('decline'),
  disability_status: z.enum(SELF_ID_CHOICES.disability_status).default('decline'),
}).strict()

/** Earlier versions had consent keys for the boxes `agreements` now covers; both true read as `accept` when `agreements` is unset, and they are dropped either way. */
const LEGACY_AGREEMENT_CONSENTS = ['privacy_policy', 'terms'] as const

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function migrateLegacyAgreementConsents(apply: unknown): unknown {
  if (!isTable(apply) || !isTable(apply.consents)) return apply
  const consents = apply.consents
  if (!LEGACY_AGREEMENT_CONSENTS.some((key) => key in consents)) return apply
  const legacyAccepted = LEGACY_AGREEMENT_CONSENTS.every((key) => consents[key] === true)
  const current = Object.fromEntries(Object.entries(consents).filter(([key]) => !(LEGACY_AGREEMENT_CONSENTS as readonly string[]).includes(key)))
  const migrated: Record<string, unknown> = { ...apply, consents: current }
  if (legacyAccepted && apply.agreements === undefined) migrated.agreements = 'accept'
  return migrated
}

/** Earlier versions offered `posting_range_upper` with its `salary_floor`; the mode reads as `match_scaled` and the floor is dropped, so an old file still loads and the next save writes neither. */
const LEGACY_SALARY_MODES = ['posting_range_upper'] as const
const LEGACY_SALARY_KEYS = ['salary_floor'] as const

function migrateLegacySalary(apply: unknown): unknown {
  if (!isTable(apply)) return apply
  const migrated = Object.fromEntries(Object.entries(apply).filter(([key]) => !(LEGACY_SALARY_KEYS as readonly string[]).includes(key)))
  if ((LEGACY_SALARY_MODES as readonly unknown[]).includes(apply.salary_mode)) migrated.salary_mode = 'match_scaled'
  return migrated
}

const migrateLegacyApply = (apply: unknown): unknown => migrateLegacySalary(migrateLegacyAgreementConsents(apply))

const DEFAULT_APPROVALS_BEFORE_AUTO = 10
/** Days after an application closed as rejected, withdrawn or unanswered before its role may be applied to again. */
export const DEFAULT_REAPPLY_AFTER_DAYS = 90

const Amount = z.number().int().nonnegative().default(0)

export const STANDARD_ANSWER_DEFAULT = 'No'

export const ApplyManifest = z.object({
  autonomy: z.enum(AUTONOMY_MODES).default(FULL_AUTO.apply.autonomy),
  approvals_before_auto: z.number().int().positive().default(DEFAULT_APPROVALS_BEFORE_AUTO),
  consents: Consents.default(() => Consents.parse({})),
  eeo: z.enum(EEO_MODES).default(EEO_DEFAULT),
  agreements: z.enum(AGREEMENT_MODES).default(AGREEMENTS_DEFAULT),
  self_id: SelfId.default(() => SelfId.parse({})),
  ats_accounts: z.enum(['never', 'reuse', 'create']).default(FULL_AUTO.apply.ats_accounts),
  email_codes: z.enum(['ask', 'auto_from_mail']).default(FULL_AUTO.apply.email_codes),
  salary_mode: z.enum(SALARY_MODES).default(FULL_AUTO.apply.salary_mode),
  salary_fixed_total: Amount,
  salary_fixed_base: Amount,
  uploads: z.array(z.enum(UPLOAD_KINDS)).default(() => [...FULL_AUTO.apply.uploads]),
  cover_letter: z.enum(['only_when_required', 'never', 'always']).default(FULL_AUTO.apply.cover_letter),
  tailor_cv: z.enum(['never', 'when_bottleneck', 'always']).default(FULL_AUTO.apply.tailor_cv),
  approve_tailored_cv: z.boolean().default(true),
  free_text: z.enum(['never', 'draft_for_approval', 'auto_from_profile']).default(FULL_AUTO.apply.free_text),
  skip_companies: z.array(z.string()).default(() => []),
  max_per_run: z.number().int().positive().default(FULL_AUTO.apply.max_per_run),
  reapply_after_days: z.number().int().min(0).default(DEFAULT_REAPPLY_AFTER_DAYS),
  skill_years: z.enum(SKILL_YEARS_MODES).default(DEFAULT_SKILL_YEARS_MODE),
  marker: z.boolean().default(true),
  interview_accommodations: z.string().default(STANDARD_ANSWER_DEFAULT),
  knows_employee: z.string().default(STANDARD_ANSWER_DEFAULT),
  answers: z.record(z.string(), z.string()).default(() => ({})),
}).strict()

export const TrackSettings = z.looseObject({
  auto_apply_interview_signals: z.boolean().default(FULL_AUTO.track.auto_apply_interview_signals),
  mail_account: accountSetting('mail'),
})

const CvSectionOrder = z.array(z.enum(CV_SECTIONS))
  .refine(isCvSectionOrder, `must list each of ${CV_SECTIONS.join(', ')} exactly once`)

const CvOrderRule = z.object({
  title_keywords: z.array(z.string().trim().min(1)).min(1),
  order: CvSectionOrder,
}).strict()

export const CvSettings = z.looseObject({
  page_limit: z.number().int().min(CV_PAGE_LIMITS[0]).max(CV_PAGE_LIMITS.at(-1)!).default(2),
  section_order_mode: z.enum(CV_SECTION_ORDER_MODES).default('agent'),
  section_order: CvSectionOrder.default(() => [...DEFAULT_CV_SECTION_ORDER]),
  order_rules: z.array(CvOrderRule).default(() => []),
  augment_experience: z.boolean().default(true),
  augment_skills: z.boolean().default(true),
})

export type CvSettings = z.infer<typeof CvSettings>

/** The section order a CV for this posting title follows: the first rule with a keyword in the title, else the default; null when the agent decides. */
export function sectionOrderFor(cv: CvSettings, postingTitle: string): CvSection[] | null {
  if (cv.section_order_mode === 'agent') return null
  const title = postingTitle.toLowerCase()
  const rule = cv.order_rules.find((candidate) =>
    candidate.title_keywords.some((keyword) => title.includes(keyword.trim().toLowerCase())))
  return [...(rule?.order ?? cv.section_order)]
}

const JobSiteHost = z.string().transform((input, context) => {
  const host = normalizeJobSiteHost(input)
  if (host === null) context.addIssue({ code: 'custom', message: `"${input}" is not a job board host such as wellfound.com` })
  return host ?? z.NEVER
})

/** `[find]`: `job_sites` are the job board hosts the find skill searches beside freehire, each normalized to a bare lowercase host; a list the user saved is otherwise kept as it is. */
export const FindSettings = z.looseObject({
  job_sites: z.array(JobSiteHost).transform((hosts) => [...new Set(hosts)]).default(() => [...DEFAULT_JOB_SITE_HOSTS]),
})

export type FindSettings = z.infer<typeof FindSettings>
export const MIN_DAILY_SEND_CAP = 1
export const MAX_DAILY_SEND_CAP = 50
export const DEFAULT_DAILY_SEND_CAP = 10
export const MIN_NO_REPLY_DAYS = 1
export const MAX_NO_REPLY_DAYS = 90
export const DEFAULT_NO_REPLY_DAYS = 14

const wholeNumber = (min: number, max: number, fallback: number) =>
  z.number().int(`must be a whole number from ${min} to ${max}`).min(min).max(max).default(fallback)

/** approve_each: an intro goes out only after the user's OK on that exact text. full_auto: each drafted intro goes out without asking. */
export const NETWORK_SEND_MODES = ['approve_each', 'full_auto'] as const
export type NetworkSendMode = (typeof NETWORK_SEND_MODES)[number]
export const DEFAULT_NETWORK_SEND_MODE: NetworkSendMode = 'approve_each'

const SendMode = z.enum(NETWORK_SEND_MODES).default(DEFAULT_NETWORK_SEND_MODE)

const networkSettings = (sendMode: z.ZodType<NetworkSendMode, unknown>) => z.object({
  daily_send_cap: wholeNumber(MIN_DAILY_SEND_CAP, MAX_DAILY_SEND_CAP, DEFAULT_DAILY_SEND_CAP),
  no_reply_days: wholeNumber(MIN_NO_REPLY_DAYS, MAX_NO_REPLY_DAYS, DEFAULT_NO_REPLY_DAYS),
  send_mode: sendMode,
  mail_account: accountSetting('mail'),
  linkedin_account: accountSetting('linkedin'),
  x_account: accountSetting('x'),
}).strict()

/** Fail-safe on read: a send_mode this build does not know reads as the stricter approve_each, never as full_auto. */
export const NetworkSettings = networkSettings(SendMode.catch(DEFAULT_NETWORK_SEND_MODE))
/** A write must name a known send_mode, so a client's typo is refused instead of silently saved as approve_each. */
const NetworkSettingsInput = networkSettings(SendMode)

export type NetworkSettings = z.infer<typeof NetworkSettings>

export const SCHEDULE_TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** `[schedule]`: `jobduck schedule install` / `remove` set `enabled`; an unset `host` means the first registered one. */
export const ScheduleSettings = z.object({
  enabled: z.boolean().default(false),
  time: z.string().regex(SCHEDULE_TIME, 'must be HH:MM (24-hour, local time)').default('08:00'),
  mode: z.enum(SCHEDULE_MODES).default('find_only'),
  sort_mail: z.boolean().default(false),
  host: z.lazy(() => z.enum(hostDirectory().ids)).optional(),
}).strict()

export type ScheduleSettings = z.infer<typeof ScheduleSettings>

/** The dashboard workflows that run on the agent with their own model and effort; apply and find join later. */
export const AGENT_WORKFLOWS = ['augment'] as const
export type AgentWorkflow = (typeof AGENT_WORKFLOWS)[number]

export const AgentWorkflowSettings = z.looseObject({
  model: z.string().trim().default(''),
  effort: z.string().trim().default(''),
})

export type AgentWorkflowSettings = z.infer<typeof AgentWorkflowSettings>

const workflowDefault = () => AgentWorkflowSettings.parse({})

/** `[agent]`: per workflow, the model and effort the dashboard runs it with on the `[schedule] host` agent; blank: that agent's defaults. */
export const AgentSettings = z.looseObject(
  Object.fromEntries(AGENT_WORKFLOWS.map((workflow) => [workflow, AgentWorkflowSettings.default(workflowDefault)])) as
    Record<AgentWorkflow, z.ZodDefault<typeof AgentWorkflowSettings>>,
)

export type AgentSettings = z.infer<typeof AgentSettings>

const SettingsObject = z.object({
  modules: Modules.default(() => Modules.parse({})),
  apply: z.preprocess(migrateLegacyApply, ApplyManifest).default(() => ApplyManifest.parse({})),
  track: TrackSettings.default(() => TrackSettings.parse({})),
  cv: CvSettings.default(() => CvSettings.parse({})),
  find: FindSettings.default(() => FindSettings.parse({})),
  schedule: ScheduleSettings.default(() => ScheduleSettings.parse({})),
  agent: AgentSettings.default(() => AgentSettings.parse({})),
  network: NetworkSettings.default(() => NetworkSettings.parse({})),
})

type SettingsShape = z.infer<typeof SettingsObject>

function checkAgentChoices(settings: SettingsShape, context: z.RefinementCtx) {
  const hostId = settings.schedule.host ?? ''
  const offered = hostDirectory().runChoices(hostId)
  const agent = hostId === '' ? 'the default agent' : hostId
  for (const workflow of AGENT_WORKFLOWS) {
    for (const [key, choices] of [['model', offered.models], ['effort', offered.efforts]] as const) {
      const value = settings.agent[workflow][key]
      if (value !== '' && !choices.includes(value)) {
        context.addIssue({ code: 'custom', path: ['agent', workflow, key], message: `${agent} does not offer ${key} "${value}"` })
      }
    }
  }
}

export const Settings = SettingsObject.superRefine(checkAgentChoices)

export type Settings = z.infer<typeof Settings>

const SettingsInput = SettingsObject.extend({
  network: NetworkSettingsInput.default(() => NetworkSettingsInput.parse({})),
}).superRefine(checkAgentChoices)

export interface SettingsRead {
  settings: Settings
  warnings: SettingFallback[]
}

function readLeniently(text: string) {
  return lenientParse(Settings, parse(text) as Record<string, unknown>)
}

const publicFallback = ({ key, value, default: used }: SettingFallback): SettingFallback => ({ key, value, default: used })

/** Only text that is not TOML fails; a value this version does not accept reads as its default, with a warning. */
export function readSettings(text: string): SettingsRead {
  const read = readLeniently(text)
  return { settings: read.data, warnings: read.fallbacks.map(publicFallback) }
}

export function parseSettings(text: string): Settings {
  return readSettings(text).settings
}

export function readSettingsFile(path = settingsPath()): SettingsRead {
  return readSettings(readFileSync(path, 'utf8'))
}

export function loadSettings(path = settingsPath()): Settings {
  return readSettingsFile(path).settings
}

export function isModuleEnabled(name: ModuleName, path = settingsPath()): boolean {
  return loadSettings(path).modules[name]
}

const HEADER = [
  '# Job Duck settings. Edit them in the dashboard (jobduck dashboard, then Settings) or by hand.',
  '# Nothing runs until its module is switched on. CAPTCHAs and SMS codes always stop for you; emailed codes do too unless email_codes = "auto_from_mail".',
]

const COMMENTS: Record<string, string> = {
  'apply.autonomy': 'auto | confirm_each | confirm_batch | auto_after_approvals',
  'apply.approvals_before_auto': 'approved submissions before auto_after_approvals takes over',
  'apply.eeo': 'decline | from_profile (from_profile answers with [apply.self_id])',
  'apply.agreements': 'accept | ask (accept: the agent accepts the standard application agreements: privacy policy, data processing and terms boxes)',
  'apply.ats_accounts': 'never | reuse | create',
  'apply.self_id.gender': 'decline | male | female',
  'apply.self_id.race': 'decline | american_indian_or_alaskan_native | asian | black_or_african_american | hispanic_or_latino | native_hawaiian_or_other_pacific_islander | white | two_or_more_races',
  'apply.self_id.veteran_status': 'decline | veteran | not_veteran',
  'apply.self_id.disability_status': 'decline | yes | no',
  'apply.email_codes': 'ask | auto_from_mail',
  'apply.salary_mode': 'match_scaled | fixed | leave_blank (match_scaled: the posted range scaled by the match score, never below the profile pay_floor)',
  'apply.uploads': 'cv, cover_letter, portfolio, transcript',
  'apply.cover_letter': 'only_when_required | never | always',
  'apply.tailor_cv': 'never | when_bottleneck | always',
  'apply.approve_tailored_cv': 'a tailored CV is submitted only after you approve it in the dashboard',
  'apply.free_text': 'never | draft_for_approval | auto_from_profile',
  'apply.marker': 'paste the JobDuck-Application-Id marker into an editable field',
  'apply.interview_accommodations': 'answer to "Do you need accommodations for interviews?"',
  'apply.knows_employee': 'answer to "Do you know or are you related to anyone who works here?"',
  'cv.page_limit': 'the most pages a CV may have: 1 | 2 | 3',
  'cv.section_order_mode': 'agent | rules (agent: the cv skill picks the order per posting; rules: the first [[cv.order_rules]] whose title_keywords match the posting title, else section_order)',
  'cv.section_order': 'summary, experience, education, skills, projects, each once',
  'agent.augment.model': 'the model for augment runs, one the [schedule] host agent offers; blank: the augment skill\'s tier',
  'agent.augment.effort': 'the reasoning effort for augment runs, one the [schedule] host agent offers; blank: the agent\'s default',
  'find.job_sites': 'job board hosts the find skill searches beside freehire; remove one to switch it off',
  'track.auto_apply_interview_signals': 'record matched interview, assessment and offer emails without asking to confirm',
  'track.mail_account': 'the mail account Sort Mail and interview mail act from; blank: Sort Mail is blocked until you set it',
  'network.mail_account': 'the mail account intros are sent from; blank: email intros are blocked until you set it',
  'network.linkedin_account': 'your LinkedIn profile URL, the account intros are sent from; blank: LinkedIn intros are blocked',
  'network.x_account': 'your X handle, the account intros are sent from; blank: X intros are blocked',
  'schedule.enabled': 'set by jobduck schedule install / remove; false pauses scheduled runs',
  'schedule.time': 'HH:MM, local time',
  'schedule.mode': 'find_only | apply',
  'network.daily_send_cap': `most connection requests and first messages sent in one day, ${MIN_DAILY_SEND_CAP} to ${MAX_DAILY_SEND_CAP}`,
  'network.no_reply_days': `days after a request with no reply before the contact is marked no reply, ${MIN_NO_REPLY_DAYS} to ${MAX_NO_REPLY_DAYS}`,
  'network.send_mode': 'approve_each | full_auto (full_auto: the agent sends each drafted intro without asking, within every limit)',
  'schedule.sort_mail': 'true: the daily scheduled run also sorts job mail with the sort-mail skill',
}

function commentFor(path: string): string | undefined {
  return path === 'schedule.host' ? hostDirectory().ids.join(' | ') : COMMENTS[path]
}

const isReleasedModule = (name: string) => (RELEASED_MODULES as readonly string[]).includes(name)

function withoutUnreleasedModulesOff(settings: Record<string, unknown>): Record<string, unknown> {
  const modules = settings.modules
  if (!isTable(modules)) return settings
  const kept = Object.fromEntries(Object.entries(modules).filter(([name, on]) => isReleasedModule(name) || on !== false))
  return { ...settings, modules: kept }
}

/** Released builds parse these tables strictly, so a setting added since is written only when it differs from its default. */
const OMITTED_AT_DEFAULT: readonly { table: string; key: string; value: unknown }[] = [
  { table: 'network', key: 'send_mode', value: DEFAULT_NETWORK_SEND_MODE },
  { table: 'network', key: 'mail_account', value: '' },
  { table: 'network', key: 'linkedin_account', value: '' },
  { table: 'network', key: 'x_account', value: '' },
]

function withoutSettingsAtDefault(settings: Record<string, unknown>): Record<string, unknown> {
  const result = { ...settings }
  for (const { table, key, value } of OMITTED_AT_DEFAULT) {
    const current = result[table]
    if (!isTable(current) || current[key] !== value) continue
    result[table] = Object.fromEntries(Object.entries(current).filter(([name]) => name !== key))
  }
  return result
}

export function serializeSettings(settings: Record<string, unknown>): string {
  let table = ''
  const lines: string[] = [...HEADER]
  for (const line of stringify(withoutSettingsAtDefault(withoutUnreleasedModulesOff(settings))).trimEnd().split('\n')) {
    const header = /^\[\[?([^\]]+)\]\]?$/.exec(line)
    if (header) {
      table = header[1]!
      if (lines.at(-1) !== '') lines.push('')
    }
    const key = /^([A-Za-z0-9_]+) = /.exec(line)?.[1]
    const comment = key === undefined ? undefined : commentFor(`${table}.${key}`)
    lines.push(comment === undefined ? line : `${line}  # ${comment}`)
  }
  return `${lines.join('\n')}\n`
}

export interface StoredSettings extends SettingsRead {
  revision: string
}

const storedFrom = (text: string): StoredSettings => ({ ...readSettings(text), revision: revisionOf(text) })

export function readStoredSettings(path = settingsPath()): StoredSettings {
  return storedFrom(readOr(path, TEMPLATES['settings.toml']!))
}

/**
 * Keeps what the reader did not understand: an ignored unknown key, and the stored value of a key that fell back,
 * unless the caller set that key to something other than the default it was shown.
 */
function keepUnderstoodOnly(text: string, settings: Settings): Record<string, unknown> {
  const stored = parse(text) as Record<string, unknown>
  const read = readLeniently(text)
  const next = structuredClone({ ...stored, ...settings }) as Record<string, unknown>
  for (const path of read.ignored) setAt(next, path, valueAt(stored, path))
  for (const fallback of read.fallbacks) {
    if (Bun.deepEquals(valueAt(settings, fallback.path), fallback.default)) setAt(next, fallback.path, fallback.value)
  }
  return next
}

export function writeSettings(input: unknown, revision?: string, path = settingsPath()): StoredSettings {
  const text = readOr(path, TEMPLATES['settings.toml']!)
  checkRevision('settings.toml', text, revision)
  const settings = parseOrExplain(SettingsInput, input, 'setting')
  const next = serializeSettings(keepUnderstoodOnly(text, settings))
  writeSettingsFile(path, next)
  return storedFrom(next)
}
