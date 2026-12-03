import { readFileSync } from 'node:fs'
import { parse, stringify } from 'smol-toml'
import { z } from 'zod'
import { TEMPLATES } from '../common/assets'
import { SCHEDULE_MODES } from '../db/scheduled-runs'
import { hostDirectory } from '../common/host-directory'
import { permissionsPath } from '../common/paths'
import { checkRevision, parseOrExplain, readOr, revisionOf, writePrivateFile } from '../common/files'
import { EEO_DEFAULT, EEO_MODES } from '../profile/profile-fields'

export const MODULES = ['cv', 'find', 'track', 'apply', 'interview'] as const
export type ModuleName = (typeof MODULES)[number]

const Modules = z.object(
  Object.fromEntries(MODULES.map((name) => [name, z.boolean().default(false)])) as Record<ModuleName, z.ZodDefault<z.ZodBoolean>>,
).strict()

export const AUTONOMY_MODES = ['confirm_each', 'confirm_batch', 'auto_after_approvals'] as const
export const CONSENT_KEYS = ['privacy_policy', 'terms', 'arbitration', 'background_check', 'e_signature', 'marketing_opt_in'] as const
export const UPLOAD_KINDS = ['cv', 'cover_letter', 'portfolio', 'transcript'] as const

const Consents = z.object(
  Object.fromEntries(CONSENT_KEYS.map((key) => [key, z.boolean().default(false)])) as Record<
    (typeof CONSENT_KEYS)[number], z.ZodDefault<z.ZodBoolean>
  >,
).strict()

export const SELF_ID_CHOICES = {
  gender: ['decline', 'female', 'male', 'non_binary'],
  veteran_status: ['decline', 'not_veteran', 'veteran'],
  disability_status: ['decline', 'no', 'yes'],
} as const
export type SelfIdKey = keyof typeof SELF_ID_CHOICES
export const SELF_ID_KEYS = Object.keys(SELF_ID_CHOICES) as SelfIdKey[]

const SelfId = z.object({
  gender: z.enum(SELF_ID_CHOICES.gender).default('decline'),
  veteran_status: z.enum(SELF_ID_CHOICES.veteran_status).default('decline'),
  disability_status: z.enum(SELF_ID_CHOICES.disability_status).default('decline'),
}).strict()

const DEFAULT_APPROVALS_BEFORE_AUTO = 10
const DEFAULT_MAX_PER_RUN = 10

const Amount = z.number().int().nonnegative().default(0)

export const ApplyManifest = z.object({
  autonomy: z.enum(AUTONOMY_MODES).default('confirm_each'),
  approvals_before_auto: z.number().int().positive().default(DEFAULT_APPROVALS_BEFORE_AUTO),
  consents: Consents.default(() => Consents.parse({})),
  eeo: z.enum(EEO_MODES).default(EEO_DEFAULT),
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

export const DEFAULT_AUTO_SYNC_MINUTES = 15
/** One day; also keeps the timer far below setTimeout's 32-bit limit. */
export const MAX_AUTO_SYNC_MINUTES = 1440

export const TrackSettings = z.looseObject({
  sync_url: z.string().default(''),
  sync_token: z.string().default(''),
  auto_apply_interview_signals: z.boolean().default(false),
  auto_sync_minutes: z.number().int().nonnegative().max(MAX_AUTO_SYNC_MINUTES).default(DEFAULT_AUTO_SYNC_MINUTES),
})

export const CvSettings = z.looseObject({
  page_limit: z.number().int().positive().default(2),
})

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
  apply: ApplyManifest.default(() => ApplyManifest.parse({})),
  track: TrackSettings.default(() => TrackSettings.parse({})),
  cv: CvSettings.default(() => CvSettings.parse({})),
  schedule: ScheduleSettings.default(() => ScheduleSettings.parse({})),
})

export type Permissions = z.infer<typeof Permissions>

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
  'apply.ats_accounts': 'never | reuse | create',
  'apply.self_id.gender': 'decline | female | male | non_binary',
  'apply.self_id.veteran_status': 'decline | not_veteran | veteran',
  'apply.self_id.disability_status': 'decline | no | yes',
  'apply.email_codes': 'ask | auto_from_mail',
  'apply.salary_mode': 'posting_range_upper | fixed | leave_blank',
  'apply.uploads': 'cv, cover_letter, portfolio, transcript',
  'apply.cover_letter': 'only_when_required | never | always',
  'apply.tailor_cv': 'never | when_bottleneck | always',
  'apply.free_text': 'never | draft_for_approval | auto_from_profile',
  'apply.marker': 'paste the JobDuck-Application-Id marker into an editable field',
  'track.auto_apply_interview_signals': 'record synced interview, assessment and offer emails without asking to confirm',
  'track.auto_sync_minutes': 'while jobduck dashboard runs, sync every N minutes (0 to 1440); 0 turns it off',
  'schedule.enabled': 'set by jobduck schedule install / remove; false pauses scheduled runs',
  'schedule.time': 'HH:MM, local time',
  'schedule.mode': 'find_only | apply',
}

function commentFor(path: string): string | undefined {
  return path === 'schedule.host' ? hostDirectory().ids.join(' | ') : COMMENTS[path]
}

export function serializePermissions(permissions: Record<string, unknown>): string {
  let table = ''
  const lines: string[] = [...HEADER]
  for (const line of stringify(permissions).trimEnd().split('\n')) {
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
  const permissions = parseOrExplain(Permissions, input, 'permission')
  const next = serializePermissions({ ...(parse(text) as Record<string, unknown>), ...permissions })
  writePrivateFile(path, next)
  return { permissions: parsePermissions(next), revision: revisionOf(next) }
}
