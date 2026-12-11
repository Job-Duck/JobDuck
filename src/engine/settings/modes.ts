export const SETTINGS_MODE_IDS = ['full_auto', 'balanced', 'hands_on'] as const
export type SettingsModeId = (typeof SETTINGS_MODE_IDS)[number]
export type CurrentSettingsMode = SettingsModeId | 'custom'

type PresetValue = string | number | boolean | readonly string[]
export interface SettingsPreset {
  readonly [key: string]: PresetValue | SettingsPreset
}

/** A preset writes these values; every other setting (skip_companies, answers, self_id, marker, [schedule], [cv], [modules]) is left as it is. */
export const SETTINGS_MODES = {
  full_auto: {
    apply: {
      autonomy: 'auto',
      max_per_run: 50,
      ats_accounts: 'reuse',
      email_codes: 'auto_from_mail',
      salary_mode: 'match_scaled',
      free_text: 'auto_from_profile',
      cover_letter: 'only_when_required',
      tailor_cv: 'when_bottleneck',
      uploads: ['cv', 'cover_letter'],
      agreements: 'accept',
      consents: { background_check: true, e_signature: true, arbitration: true, marketing_opt_in: true },
      eeo: 'from_profile',
    },
    track: { auto_apply_interview_signals: true },
  },
  balanced: {
    apply: {
      autonomy: 'auto_after_approvals',
      approvals_before_auto: 10,
      max_per_run: 25,
      ats_accounts: 'reuse',
      email_codes: 'auto_from_mail',
      salary_mode: 'match_scaled',
      free_text: 'auto_from_profile',
      cover_letter: 'only_when_required',
      tailor_cv: 'when_bottleneck',
      uploads: ['cv', 'cover_letter'],
      agreements: 'accept',
      consents: { background_check: true, e_signature: true, arbitration: false, marketing_opt_in: false },
      eeo: 'decline',
    },
    track: { auto_apply_interview_signals: true },
  },
  hands_on: {
    apply: {
      autonomy: 'confirm_each',
      max_per_run: 10,
      ats_accounts: 'never',
      email_codes: 'ask',
      salary_mode: 'leave_blank',
      free_text: 'draft_for_approval',
      cover_letter: 'only_when_required',
      tailor_cv: 'always',
      uploads: ['cv'],
      agreements: 'ask',
      consents: { background_check: false, e_signature: false, arbitration: false, marketing_opt_in: false },
      eeo: 'decline',
    },
    track: { auto_apply_interview_signals: false },
  },
} as const satisfies Record<SettingsModeId, SettingsPreset>

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const sameValue = (preset: PresetValue, actual: unknown): boolean =>
  Array.isArray(preset)
    ? Array.isArray(actual) && actual.length === preset.length && preset.every((item) => actual.includes(item))
    : preset === actual

function matches(preset: SettingsPreset, settings: unknown): boolean {
  if (!isTable(settings)) return false
  return Object.entries(preset).every(([key, value]) => (isTable(value)
    ? matches(value as SettingsPreset, settings[key])
    : sameValue(value as PresetValue, settings[key])))
}

export function currentMode(settings: unknown): CurrentSettingsMode {
  return SETTINGS_MODE_IDS.find((id) => matches(SETTINGS_MODES[id], settings)) ?? 'custom'
}

function merged(settings: Record<string, unknown>, preset: SettingsPreset): Record<string, unknown> {
  const next: Record<string, unknown> = { ...settings }
  for (const [key, value] of Object.entries(preset)) {
    next[key] = isTable(value)
      ? merged(isTable(settings[key]) ? settings[key] : {}, value as SettingsPreset)
      : Array.isArray(value) ? [...value] : value
  }
  return next
}

export function withMode<T extends Record<string, unknown>>(settings: T, mode: SettingsModeId): T {
  return merged(settings, SETTINGS_MODES[mode]) as T
}

/** The ATS job boards `[find] job_sites` lists until the user saves a list of their own; each can be switched off. */
export const DEFAULT_JOB_SITES = [
  { host: 'boards.greenhouse.io', label: 'Greenhouse' },
  { host: 'jobs.lever.co', label: 'Lever' },
  { host: 'jobs.ashbyhq.com', label: 'Ashby' },
] as const
export const DEFAULT_JOB_SITE_HOSTS: readonly string[] = DEFAULT_JOB_SITES.map((site) => site.host)

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//
const WEB_SCHEME = /^https?:\/\//
const HOST_LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/
const TOP_LEVEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/

/** The job board host a host or URL names: lowercase, no scheme, `www.`, port or path; null when it names no public host. */
export function normalizeJobSiteHost(input: string): string | null {
  const text = input.trim().toLowerCase()
  if (text === '' || /\s/.test(text)) return null
  if (SCHEME.test(text) && !WEB_SCHEME.test(text)) return null
  let url: URL
  try {
    url = new URL(WEB_SCHEME.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  if (url.username || url.password) return null
  const host = url.hostname.replace(/^www\./, '')
  const labels = host.split('.')
  if (labels.length < 2 || !labels.every((label) => HOST_LABEL.test(label))) return null
  return TOP_LEVEL.test(labels.at(-1)!) ? host : null
}

/** The CV sections `[cv] section_order` and each `[[cv.order_rules]]` order list, each exactly once. */
export const CV_SECTIONS = ['summary', 'experience', 'education', 'skills', 'projects'] as const
export type CvSection = (typeof CV_SECTIONS)[number]
export const DEFAULT_CV_SECTION_ORDER: readonly CvSection[] = CV_SECTIONS

/** `agent`: the cv skill picks the order per posting; `rules`: the first matching `[[cv.order_rules]]`, else `section_order`. */
export const CV_SECTION_ORDER_MODES = ['agent', 'rules'] as const
export type CvSectionOrderMode = (typeof CV_SECTION_ORDER_MODES)[number]
export const MAX_CV_PAGES = 3
export const CV_PAGE_LIMITS = [1, 2, MAX_CV_PAGES] as const

export const isCvSectionOrder = (order: readonly string[]): boolean =>
  order.length === CV_SECTIONS.length && CV_SECTIONS.every((section) => order.includes(section))
