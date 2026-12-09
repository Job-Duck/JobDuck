import { readFileSync } from 'node:fs'
import { parse, stringify } from 'smol-toml'
import { z } from 'zod'
import { TEMPLATES } from '../common/assets'
import { SCHEDULE_MODES } from '../db/scheduled-runs'
import { hostDirectory } from '../common/host-directory'
import { permissionsPath } from '../common/paths'
import { checkRevision, parseOrExplain, readOr, revisionOf, writePrivateFile } from '../common/files'
import { AGREEMENT_MODES, AGREEMENTS_DEFAULT, EEO_DEFAULT, EEO_MODES } from '../profile/profile-fields'

/** Every released build parses `[modules]` strictly over these, so a switch outside them is written only when on. */
export const RELEASED_MODULES = ['cv', 'find', 'track', 'apply', 'interview'] as const
export const MODULES = [...RELEASED_MODULES, 'network'] as const
export type ModuleName = (typeof MODULES)[number]

const Modules = z.object(
  Object.fromEntries(MODULES.map((name) => [name, z.boolean().default(false)])) as Record<ModuleName, z.ZodDefault<z.ZodBoolean>>,
).strict()

export const AUTONOMY_MODES = ['confirm_each', 'confirm_batch', 'auto_after_approvals'] as const
export const CONSENT_KEYS = ['arbitration', 'background_check', 'e_signature', 'marketing_opt_in'] as const
export const UPLOAD_KINDS = ['cv', 'cover_letter', 'portfolio', 'transcript'] as const

const Consents = z.object(
  Object.fromEntries(CONSENT_KEYS.map((key) => [key, z.boolean().default(false)])) as Record<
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

const DEFAULT_APPROVALS_BEFORE_AUTO = 10
const DEFAULT_MAX_PER_RUN = 10

const Amount = z.number().int().nonnegative().default(0)

export const ApplyManifest = z.object({
  autonomy: z.enum(AUTONOMY_MODES).default('confirm_each'),
  approvals_before_auto: z.number().int().positive().default(DEFAULT_APPROVALS_BEFORE_AUTO),
  consents: Consents.default(() => Consents.parse({})),
  eeo: z.enum(EEO_MODES).default(EEO_DEFAULT),
  agreements: z.enum(AGREEMENT_MODES).default(AGREEMENTS_DEFAULT),
  self_id: SelfId.default(() => SelfId.parse({})),
  ats_accounts: z.enum(['never', 'reuse', 'create']).default('never'),
  email_codes: z.enum(['ask', 'auto_from_mail']).default('ask'),
  salary_mode: z.enum(['posting_range_upper', 'fixed', 'leave_blank']).default('leave_blank'),
  salary_floor: Amount,
  salary_fixed_total: Amount,
  salary_fixed_base: Amount,
  uploads: z.array(z.enum(UPLOAD_KINDS)).default(() => ['cv' as const]),
  cover_letter: z.enum(['only_when_required', 'never', 'always']).default('only_when_required'),
  tailor_cv: z.enum(['never', 'when_bottleneck', 'always']).default('never'),
  free_text: z.enum(['never', 'draft_for_approval', 'auto_from_profile']).default('draft_for_approval'),
  skip_companies: z.array(z.string()).default(() => []),
  max_per_run: z.number().int().positive().default(DEFAULT_MAX_PER_RUN),
  marker: z.boolean().default(true),
  answers: z.record(z.string(), z.string()).default(() => ({})),
}).strict()

export const TrackSettings = z.looseObject({
  auto_apply_interview_signals: z.boolean().default(false),
})

export const CvSettings = z.looseObject({
  page_limit: z.number().int().positive().default(2),
})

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
  host: z.lazy(() => z.enum(hostDirectory().ids)).optional(),
}).strict()

export type ScheduleSettings = z.infer<typeof ScheduleSettings>

export const Permissions = z.object({
  modules: Modules.default(() => Modules.parse({})),
  apply: z.preprocess(migrateLegacyAgreementConsents, ApplyManifest).default(() => ApplyManifest.parse({})),
  track: TrackSettings.default(() => TrackSettings.parse({})),
  cv: CvSettings.default(() => CvSettings.parse({})),
  schedule: ScheduleSettings.default(() => ScheduleSettings.parse({})),
  network: NetworkSettings.default(() => NetworkSettings.parse({})),
})

export type Permissions = z.infer<typeof Permissions>

const PermissionsInput = Permissions.extend({
  network: NetworkSettingsInput.default(() => NetworkSettingsInput.parse({})),
})

export function parsePermissions(text: string): Permissions {
  return Permissions.parse(parse(text))
}

export function loadPermissions(path = permissionsPath()): Permissions {
  return parsePermissions(readFileSync(path, 'utf8'))
}

export function isModuleEnabled(name: ModuleName, path = permissionsPath()): boolean {
  return loadPermissions(path).modules[name]
}

const HEADER = [
  '# Job Duck permissions. Edit them in the dashboard (jobduck dashboard, then Settings) or by hand.',
  '# Nothing runs until its module is switched on. CAPTCHAs and SMS codes always stop for you; emailed codes do too unless email_codes = "auto_from_mail".',
]

const COMMENTS: Record<string, string> = {
  'apply.autonomy': 'confirm_each | confirm_batch | auto_after_approvals',
  'apply.approvals_before_auto': 'approved submissions before auto_after_approvals takes over',
  'apply.eeo': 'decline | from_profile (from_profile answers with [apply.self_id])',
  'apply.agreements': 'accept | ask (accept: the agent accepts the standard application agreements: privacy policy, data processing and terms boxes)',
  'apply.ats_accounts': 'never | reuse | create',
  'apply.self_id.gender': 'decline | male | female',
  'apply.self_id.race': 'decline | american_indian_or_alaskan_native | asian | black_or_african_american | hispanic_or_latino | native_hawaiian_or_other_pacific_islander | white | two_or_more_races',
  'apply.self_id.veteran_status': 'decline | veteran | not_veteran',
  'apply.self_id.disability_status': 'decline | yes | no',
  'apply.email_codes': 'ask | auto_from_mail',
  'apply.salary_mode': 'posting_range_upper | fixed | leave_blank',
  'apply.uploads': 'cv, cover_letter, portfolio, transcript',
  'apply.cover_letter': 'only_when_required | never | always',
  'apply.tailor_cv': 'never | when_bottleneck | always',
  'apply.free_text': 'never | draft_for_approval | auto_from_profile',
  'apply.marker': 'paste the JobDuck-Application-Id marker into an editable field',
  'track.auto_apply_interview_signals': 'record matched interview, assessment and offer emails without asking to confirm',
  'schedule.enabled': 'set by jobduck schedule install / remove; false pauses scheduled runs',
  'schedule.time': 'HH:MM, local time',
  'schedule.mode': 'find_only | apply',
  'network.daily_send_cap': `most connection requests and first messages sent in one day, ${MIN_DAILY_SEND_CAP} to ${MAX_DAILY_SEND_CAP}`,
  'network.no_reply_days': `days after a request with no reply before the contact is marked no reply, ${MIN_NO_REPLY_DAYS} to ${MAX_NO_REPLY_DAYS}`,
  'network.send_mode': 'approve_each | full_auto (full_auto: the agent sends each drafted intro without asking, within every limit)',
}

function commentFor(path: string): string | undefined {
  return path === 'schedule.host' ? hostDirectory().ids.join(' | ') : COMMENTS[path]
}

const isReleasedModule = (name: string) => (RELEASED_MODULES as readonly string[]).includes(name)

function withoutUnreleasedModulesOff(permissions: Record<string, unknown>): Record<string, unknown> {
  const modules = permissions.modules
  if (!isTable(modules)) return permissions
  const kept = Object.fromEntries(Object.entries(modules).filter(([name, on]) => isReleasedModule(name) || on !== false))
  return { ...permissions, modules: kept }
}

/** Released builds parse these tables strictly, so a setting added since is written only when it differs from its default. */
const OMITTED_AT_DEFAULT: readonly { table: string; key: string; value: unknown }[] = [
  { table: 'network', key: 'send_mode', value: DEFAULT_NETWORK_SEND_MODE },
]

function withoutSettingsAtDefault(permissions: Record<string, unknown>): Record<string, unknown> {
  const result = { ...permissions }
  for (const { table, key, value } of OMITTED_AT_DEFAULT) {
    const current = result[table]
    if (!isTable(current) || current[key] !== value) continue
    result[table] = Object.fromEntries(Object.entries(current).filter(([name]) => name !== key))
  }
  return result
}

export function serializePermissions(permissions: Record<string, unknown>): string {
  let table = ''
  const lines: string[] = [...HEADER]
  for (const line of stringify(withoutSettingsAtDefault(withoutUnreleasedModulesOff(permissions))).trimEnd().split('\n')) {
    const header = /^\[([^\]]+)\]$/.exec(line)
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

export interface StoredPermissions {
  permissions: Permissions
  revision: string
}

export function readStoredPermissions(path = permissionsPath()): StoredPermissions {
  const text = readOr(path, TEMPLATES['permissions.toml']!)
  return { permissions: parsePermissions(text), revision: revisionOf(text) }
}

export function writePermissions(input: unknown, revision?: string, path = permissionsPath()): StoredPermissions {
  const text = readOr(path, TEMPLATES['permissions.toml']!)
  checkRevision('permissions.toml', text, revision)
  const permissions = parseOrExplain(PermissionsInput, input, 'permission')
  const next = serializePermissions({ ...(parse(text) as Record<string, unknown>), ...permissions })
  writePrivateFile(path, next)
  return { permissions: parsePermissions(next), revision: revisionOf(next) }
}
