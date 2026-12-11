import {
  AGREEMENT_OPTIONS, conditionHolds, EEO_OPTIONS, FIELD_GROUP, FIELD_GROUPS, PROFILE_FIELDS, questionFor,
  type FieldGroup, type FieldOption, type FieldSpec, type FieldStores, type FieldType,
} from '../../../src/engine/profile/profile-fields'
import { SENIORITIES } from '../../../src/engine/posting/fields'
import { SKILL_YEARS_MODES, type SkillYearsMode } from '../../../src/engine/profile/profile-skill-schema'
import { DEFAULT_JOB_SITES, normalizeJobSiteHost } from '../../../src/engine/settings/modes'
import { DAILY_SEND_CAP_BOUNDS, NO_REPLY_DAYS_BOUNDS } from './network'
import { setPath } from './paths'
import { TARGET_KEYS } from './wizard-targets'

export type Draft = Record<string, unknown>
export type Choice = readonly [value: string, label: string]

export interface Column {
  name: string
  label: string
  placeholder: string
  lines?: boolean
}

export interface Field {
  key: string
  label: string
  type?: 'text' | 'email' | 'tel' | 'url' | 'password' | 'checkbox' | 'switch' | 'select' | 'number' | 'tags' | 'checks' | 'record' | 'list' | 'locations' | 'seniority' | 'textarea' | 'yesno'
  placeholder?: string
  help?: string
  wide?: boolean
  autocomplete?: string
  options?: readonly Choice[]
  suggest?: readonly string[]
  min?: number
  max?: number
  step?: number
  columns?: readonly Column[]
  addLabel?: string
  anyLabel?: string
  /** For `checks`: an input below the boxes adds an entry `normalize` accepts, checked, and each added entry can be removed. */
  allowCustom?: boolean
  normalize?: (input: string) => string | null
  when?: (draft: Draft) => boolean
  after?: (draft: Draft, value: unknown) => Draft
}

export interface Group {
  title: string
  help?: string
  fields: Field[]
  when?: (draft: Draft) => boolean
}

export const SENIORITY = SENIORITIES
export const COMPANY_STAGES = ['seed', 'series_a', 'series_b', 'series_c', 'growth', 'public'] as const

export const YES_NO = [['yes', 'Yes'], ['no', 'No']] as const satisfies readonly Choice[]
export type YesNo = (typeof YES_NO)[number][0]
export const NOT_ANSWERED = 'Not Answered'

export const yesNoOf = (value: unknown): YesNo | undefined => (value === true ? 'yes' : value === false ? 'no' : undefined)
export const fromYesNo = (choice: YesNo): boolean => choice === 'yes'

const CONTROL_FOR: Readonly<Record<FieldType, NonNullable<Field['type']>>> = {
  text: 'text',
  email: 'email',
  tel: 'tel',
  url: 'url',
  number: 'number',
  boolean: 'yesno',
  select: 'select',
  'multi-select': 'checks',
  strings: 'tags',
  records: 'list',
}

const HALF_YEAR = 0.5
const SALARY_STEP = 1000
const WIDE = { wide: true } as const
const LONG_TEXT = { type: 'textarea', wide: true } as const
/** Shown whatever its requiredWhen condition, which then only decides whether it is required. */
const ALWAYS_SHOWN = { when: undefined } as const

const PRESENTATION: Readonly<Record<string, Partial<Field>>> = {
  name: { autocomplete: 'name' },
  middle_name: { autocomplete: 'additional-name' },
  email: { autocomplete: 'email' },
  phone: { autocomplete: 'tel' },
  preferred_name: { autocomplete: 'nickname' },
  postal_code: { autocomplete: 'postal-code' },
  languages: WIDE,
  relocation_locations: WIDE,
  visa_type: ALWAYS_SHOWN,
  visa_note: WIDE,
  years_experience: { step: HALF_YEAR },
  target_titles: WIDE,
  seniority: { type: 'seniority' },
  work_modes: { anyLabel: 'Any' },
  locations: { type: 'locations' },
  pay_floor: { step: SALARY_STEP },
  company_stages: { suggest: COMPANY_STAGES },
  deal_breakers: WIDE,
  skip_companies: WIDE,
  job_sites: { wide: true, addLabel: 'Add a job site' },
  cv_files: { wide: true, addLabel: 'Add a CV file' },
  summary: LONG_TEXT,
  career_dna: LONG_TEXT,
  experience: { wide: true, addLabel: 'Add a role' },
  projects: { wide: true, addLabel: 'Add a project' },
  education: { wide: true, addLabel: 'Add a school' },
  skills: WIDE,
  writing_style: LONG_TEXT,
  fixed_facts: WIDE,
}

const GROUP_HELP: Partial<Record<FieldGroup, string>> = {
  [FIELD_GROUP.contact]: 'Used on applications and at the top of your CV.',
  [FIELD_GROUP.search]: 'Job Duck only suggests postings that match these. Press Enter after each one.',
  [FIELD_GROUP.background]: 'CVs, cover letters and answers are written only from what you put here. Real numbers beat adjectives.',
}

const NO_MODULES: FieldStores['settings'] = { modules: {} }

export function schemaOptions(key: string): Choice[] {
  const spec: FieldSpec | undefined = PROFILE_FIELDS.find((field) => field.key === key)
  return (spec?.options ?? []).map(({ value, label }) => [value, label] as const)
}

export const choicesWith = (options: readonly Choice[], value: unknown): readonly Choice[] =>
  typeof value === 'string' && value.trim() !== '' && !options.some(([option]) => option === value)
    ? [...options, [value, value]]
    : options

const choicesOf = (options: readonly FieldOption[]): Choice[] => options.map(({ value, label }) => [value, label] as const)

export function fieldOf(spec: FieldSpec): Field {
  const condition = spec.requiredWhen
  return {
    key: spec.key,
    label: spec.label,
    type: CONTROL_FOR[spec.type],
    placeholder: spec.placeholder,
    help: spec.help,
    min: spec.min,
    options: spec.options && choicesOf(spec.options),
    columns: spec.columns?.map(({ key, label, placeholder, type }) => ({ name: key, label, placeholder, lines: type === 'strings' })),
    when: condition && ((draft: Draft) => conditionHolds(condition, { profile: draft, settings: NO_MODULES })),
    ...PRESENTATION[spec.key],
  }
}

const PROFILE_SPECS: readonly FieldSpec[] = PROFILE_FIELDS.filter((field) => field.store === 'profile')

export function profileField(key: string): Field {
  const spec = PROFILE_SPECS.find((field) => field.key === key)
  if (!spec) throw new Error(`no profile field named "${key}" in the field schema`)
  return fieldOf(spec)
}

export const PROFILE_GROUPS: Group[] = FIELD_GROUPS
  .map((title) => ({
    title,
    help: GROUP_HELP[title],
    fields: PROFILE_SPECS.filter((spec) => spec.group === title).map(fieldOf),
  }))
  .filter((group) => group.fields.length > 0)

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export function changedFields(draft: Draft, original: Draft): Draft {
  return Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== undefined && !same(value, original[key])))
}

export const MODULES = [
  ['cv', 'CV', 'Write and tailor CVs from your profile.'],
  ['find', 'Find', 'Search for postings that fit you.'],
  ['track', 'Track', 'Keep applications in the local database and this dashboard.'],
  ['apply', 'Apply', 'Fill in and submit applications in your browser. Turns on Find and Track.'],
  ['interview', 'Interview', 'Prepare for interviews on tracked applications.'],
  ['network', 'Network', 'Find recruiters, hiring managers and founders, and send intros, by default only after you approve each one.'],
] as const

export function withModule(modules: Record<string, boolean>, key: string, on: boolean): Record<string, boolean> {
  const next = { ...modules, [key]: on }
  if (key === 'apply' && on) Object.assign(next, { find: true, track: true })
  return next
}

const flag = (path: string) => (draft: Draft) => {
  let node: unknown = draft
  for (const key of path.split('.')) node = node == null ? undefined : (node as Draft)[key]
  return Boolean(node)
}
const applyOn = flag('modules.apply')
const findOn = flag('modules.find')
const applyValue = (draft: Draft, key: string) => (draft.apply as Draft | undefined)?.[key]
const cvRulesMode = (draft: Draft) => (draft.cv as Draft | undefined)?.section_order_mode === 'rules'
const selfIdOn = (draft: Draft) => applyValue(draft, 'eeo') === 'from_profile'
const salaryFixed = (draft: Draft) => applyValue(draft, 'salary_mode') === 'fixed'
const JOB_SITE_CHOICES: Choice[] = DEFAULT_JOB_SITES.map(({ host, label }) => [host, `${label} (${host})`] as const)
const selfIdOptions = (questionId: string): Choice[] => (questionFor('US', questionId)?.choices ?? [])
  .map(({ value, label }) => [value, label] as const)

const SKILL_YEARS_LABELS: Readonly<Record<SkillYearsMode, string>> = { since_first_use: 'Since First Use', overall: 'Overall' }

export const AGENT_GROUP_TITLE = 'Agent And Scheduled Runs'
export const FORM_ANSWERS_TITLE = 'Form Answers'
export const CAREER_DNA_TITLE = 'Career DNA'
export const SEARCH_TARGETS_TITLE = 'Search Targets'
export const SAVED_ANSWERS_KEY = 'apply.answers'
export const AGENT_HOST_KEY = 'schedule.host'
export const AUGMENT_MODEL_KEY = 'agent.augment.model'
export const AUGMENT_EFFORT_KEY = 'agent.augment.effort'

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    title: 'Modules',
    tab: 'general',
    help: 'Nothing runs until its module is on.',
    fields: MODULES.map(([key, label, help]) => ({
      key: `modules.${key}`, label, help, type: 'switch' as const,
      after: key === 'apply'
        ? (draft: Draft, on: unknown) => (on ? setPath(setPath(draft, 'modules.find', true), 'modules.track', true) : draft)
        : undefined,
    })),
  },
  {
    title: 'Applying',
    tab: 'applications',
    when: applyOn,
    fields: [
      { key: 'apply.autonomy', label: 'Before Submitting', type: 'select', options: [['auto', 'Submit on its own'], ['confirm_each', 'Ask me before every submission'], ['confirm_batch', 'Ask me once per batch'], ['auto_after_approvals', 'Submit on its own after enough approvals']] },
      { key: 'apply.approvals_before_auto', label: 'Approvals Before Submitting On Its Own', type: 'number', min: 1, when: (d) => applyValue(d, 'autonomy') === 'auto_after_approvals' },
      { key: 'apply.max_per_run', label: 'Most Applications Per Run', type: 'number', min: 1 },
      { key: 'apply.reapply_after_days', label: 'Reapply After (Days)', type: 'number', min: 0, help: 'A role closed as rejected, withdrawn or unanswered can be applied to again after this many days.' },
      { key: 'apply.skill_years', label: 'Years Of A Skill', type: 'select', options: SKILL_YEARS_MODES.map((mode) => [mode, SKILL_YEARS_LABELS[mode]] as const), help: "For \"N+ years of <skill>\" questions. Since First Use counts from each skill's first-use date; Overall uses your total Years Of Experience, for when your CV leaves out older roles." },
      { key: 'apply.uploads', label: 'Files It May Upload', type: 'checks', options: [['cv', 'CV'], ['cover_letter', 'Cover letter'], ['portfolio', 'Portfolio'], ['transcript', 'Transcript']] },
      { key: 'apply.cover_letter', label: 'Cover Letters', type: 'select', options: [['only_when_required', 'Only when required'], ['never', 'Never'], ['always', 'Always']] },
      { key: 'apply.tailor_cv', label: 'Tailor The CV', type: 'select', options: [['never', 'Never, use my stock CV'], ['when_bottleneck', 'Only when the stock CV hides a must-have'], ['always', 'Always']] },
      { key: 'apply.approve_tailored_cv', label: 'Approve A Tailored CV Before It Is Submitted', type: 'switch', help: 'The agent submits a CV it tailored only after you approve it on the CVs page.' },
      { key: 'apply.free_text', label: 'Free-Text Questions', type: 'select', options: [['draft_for_approval', 'Draft an answer for me to approve'], ['auto_from_profile', 'Answer from my profile'], ['never', 'Stop and ask me']] },
      { key: 'apply.ats_accounts', label: 'Job-Site Accounts', type: 'select', options: [['never', 'Stop when a site needs an account'], ['reuse', 'I sign in to accounts I already have'], ['create', 'Create one with my email; I set the password']] },
      { key: 'apply.email_codes', label: 'Emailed Verification Codes', type: 'select', options: [['ask', 'Stop and ask me'], ['auto_from_mail', 'Read the code from my mail']], help: "Uses your agent's own mail tool, only for a code the open form just sent. SMS codes and CAPTCHAs always stop for you." },
      { key: 'apply.marker', label: 'Add A Tracking Line To An Optional Free-Text Field', type: 'checkbox', help: 'Lets a later email be matched to the application.' },
      { key: 'apply.skip_companies', label: 'Companies Never To Apply To', type: 'tags', wide: true },
    ],
  },
  {
    title: 'Salary Questions',
    tab: 'applications',
    when: applyOn,
    fields: [
      { key: 'apply.salary_mode', label: 'How To Answer', type: 'select', options: [['match_scaled', 'Scale within the posted range by my match score'], ['leave_blank', 'Leave blank; ask me when required'], ['fixed', 'Fixed numbers']] },
      { key: 'apply.salary_fixed_total', label: 'Total Compensation', type: 'number', step: SALARY_STEP, when: salaryFixed },
      { key: 'apply.salary_fixed_base', label: 'Base Salary', type: 'number', step: SALARY_STEP, when: salaryFixed },
    ],
  },
  {
    title: 'Consents It May Give',
    tab: 'applications',
    help: 'Checked boxes are agreed to without asking. Unchecked means the agent stops and asks you each time.',
    when: applyOn,
    fields: [
      ['arbitration', 'Arbitration Agreements'], ['background_check', 'Background Checks'], ['e_signature', 'Electronic Signature'],
      ['marketing_opt_in', 'Marketing Emails'],
    ].map(([key, label]) => ({ key: `apply.consents.${key}`, label: label!, type: 'checkbox' as const })),
  },
  {
    title: CAREER_DNA_TITLE,
    tab: 'jobs',
    view: 'career-dna',
    store: 'profile',
    help: 'The five Career DNA questions from the welcome wizard. Job Duck ranks postings by them.',
    fields: [],
  },
  {
    title: SEARCH_TARGETS_TITLE,
    tab: 'jobs',
    store: 'profile',
    help: 'Job Duck only suggests postings that match these. The same as Profile → What You\'re Looking For.',
    fields: TARGET_KEYS.map((key) => ({ ...profileField(key), ...ALWAYS_SHOWN })),
  },
  {
    title: 'Job Sites',
    tab: 'jobs',
    help: "Job boards your agent searches beside freehire: in your browser, or as a site:<host> web search when a board has no search page of its own. Add any board by its host or URL, and clear one to stop searching it. Your own saved searches (a URL with filters) go in Job Sites on the Profile page. Save to keep your changes.",
    when: findOn,
    fields: [
      {
        key: 'find.job_sites', label: 'Job Boards', type: 'checks', wide: true, options: JOB_SITE_CHOICES,
        allowCustom: true, normalize: normalizeJobSiteHost, addLabel: 'Add A Job Board', placeholder: 'wellfound.com or https://wellfound.com/jobs',
      },
    ],
  },
  {
    title: FORM_ANSWERS_TITLE,
    tab: 'applications',
    view: 'form-answers',
    help: 'These are the answers your agent puts on application forms. The profile ones are the same as Profile → Contact and Work Eligibility, so a change here shows there too.',
    fields: [
      { key: 'apply.agreements', label: 'Standard Application Agreements', type: 'select', options: choicesOf(AGREEMENT_OPTIONS), help: 'The privacy policy, data processing consent and terms boxes of the application.' },
      { key: 'apply.eeo', label: 'Demographic Questions', type: 'select', options: choicesOf(EEO_OPTIONS), help: 'Voluntary questions on US application forms. Answers stay on this computer.' },
      { key: 'apply.self_id.gender', label: 'Gender', type: 'select', when: selfIdOn, options: selfIdOptions('gender') },
      { key: 'apply.self_id.race', label: 'Race', type: 'select', when: selfIdOn, options: selfIdOptions('race') },
      { key: 'apply.self_id.veteran_status', label: 'Veteran Status', type: 'select', when: selfIdOn, options: selfIdOptions('protected_veteran') },
      { key: 'apply.self_id.disability_status', label: 'Disability Status', type: 'select', when: selfIdOn, options: selfIdOptions('disability') },
      { key: 'apply.interview_accommodations', label: 'Do You Need Accommodations For Interviews?', type: 'text', wide: true, help: 'Typed into forms that ask this question. Starts as "No".' },
      { key: 'apply.knows_employee', label: 'Do You Know Or Are You Related To Anyone Who Works Here?', type: 'text', wide: true, help: 'Typed into forms that ask this question. Starts as "No".' },
      {
        key: SAVED_ANSWERS_KEY, label: 'Other Saved Answers', type: 'record', wide: true, addLabel: 'Add An Answer',
        help: 'Answers to other questions forms ask often, such as "Why do you want to work here?".',
        columns: [{ name: 'key', label: 'Question', placeholder: 'Question' }, { name: 'value', label: 'Answer', placeholder: 'Answer' }],
      },
    ],
  },
  {
    title: 'Email Tracking',
    tab: 'applications',
    when: flag('modules.track'),
    fields: [
      { key: 'track.auto_apply_interview_signals', label: 'Record Interview, Assessment And Offer Emails Without Asking', type: 'checkbox', help: 'Off: each one waits on the Applications tab for you to confirm or dismiss.' },
      { key: 'schedule.sort_mail', label: 'Sort Mail Daily', type: 'switch', help: "The daily scheduled run sorts your job mail after its other work. It needs scheduled runs on and your agent's mail connector." },
      { key: 'track.mail_account', label: 'Mail Account', type: 'email', placeholder: 'you@example.com', help: 'The agent checks it is signed in to this account before it moves mail or replies in your name; Sort Mail is blocked until it is set.' },
    ],
  },
  {
    title: AGENT_GROUP_TITLE,
    tab: 'general',
    help: 'Your agent runs the dashboard chats and, while Find is on, a daily run with nobody watching. Run jobduck schedule install in a terminal once to add that job to your computer; jobduck schedule remove takes it away.',
    fields: [
      { key: 'schedule.enabled', label: 'Run On A Timer', type: 'switch', when: findOn, help: 'Off pauses scheduled runs; the job on your computer stays until you remove it.' },
      { key: 'schedule.time', label: 'Time Of Day', placeholder: '08:00', when: findOn, help: "24-hour HH:MM in your computer's time. Run jobduck schedule install again after changing it." },
      { key: 'schedule.mode', label: 'What It Does', type: 'select', when: findOn, options: [['find_only', 'Find postings and save a shortlist'], ['apply', 'Apply, within the Applying settings']], help: 'Apply submits on its own only after enough approvals; everything else is saved as pending for you.' },
      { key: AGENT_HOST_KEY, label: 'Agent', type: 'select', options: [], help: 'The agent for scheduled runs and dashboard chats. Empty: the first agent registered in this workspace, else Claude Code.' },
      { key: AUGMENT_MODEL_KEY, label: 'Augment Model', type: 'select', options: [], help: 'The model for Augment and Augment Skills. Default: the augment skill\'s own tier.' },
      { key: AUGMENT_EFFORT_KEY, label: 'Augment Effort', type: 'select', options: [], help: 'The reasoning effort for Augment and Augment Skills. Default: your agent\'s own.' },
    ],
  },
  {
    title: 'Networking',
    tab: 'network',
    when: flag('modules.network'),
    fields: [
      { key: 'network.send_mode', label: 'Send Mode', type: 'select', options: [['approve_each', 'Ask me before every message'], ['full_auto', 'Send drafted intros on their own']], help: "Full auto still keeps the daily send cap, the pause between sends and one intro per person. LinkedIn's terms forbid automated messaging, so full auto there is at your own risk." },
      { key: 'network.daily_send_cap', label: 'Daily Send Cap', type: 'number', ...DAILY_SEND_CAP_BOUNDS, help: 'Most connection requests and first messages sent in one day.' },
      { key: 'network.no_reply_days', label: 'No Reply After Days', type: 'number', ...NO_REPLY_DAYS_BOUNDS, help: 'Days after a request with no reply before the contact is marked No Reply.' },
      { key: 'network.mail_account', label: 'Mail Account', type: 'email', placeholder: 'you@example.com', help: 'The agent checks it is signed in to this account before it sends an email intro in your name; email intros are blocked until it is set.' },
      { key: 'network.linkedin_account', label: 'LinkedIn Profile', type: 'url', placeholder: 'https://www.linkedin.com/in/your-name', help: 'The agent checks it is signed in to this profile before it sends on LinkedIn in your name; LinkedIn intros are blocked until it is set.' },
      { key: 'network.x_account', label: 'X Handle', placeholder: '@your_handle', help: 'The agent checks it is signed in to this account before it sends on X in your name; X intros are blocked until it is set.' },
    ],
  },
  {
    title: 'CV Tailoring',
    tab: 'cvs',
    view: 'cv-tailoring',
    help: 'How the cv skill shapes every CV it writes. Save to keep your changes.',
    when: flag('modules.cv'),
    fields: [
      { key: 'cv.page_limit', label: 'Max Pages' },
      { key: 'cv.section_order_mode', label: 'Section Order' },
      { key: 'cv.section_order', label: 'Default Order', when: cvRulesMode },
      { key: 'cv.order_rules', label: 'Order Rules', when: cvRulesMode },
    ],
  },
  {
    title: 'Profile Augmentation',
    tab: 'cvs',
    help: 'What the augment skill adds to your profile for CVs to pick from. Save to keep your changes.',
    when: flag('modules.cv'),
    fields: [
      {
        key: 'cv.augment_experience', label: 'Augment Experience', type: 'switch',
        help: 'Breaks each role into accepted facts, the bullets a tailored CV picks from.',
      },
      {
        key: 'cv.augment_skills', label: 'Augment Skills', type: 'switch',
        help: 'Researches the skills your target roles ask for; you confirm the ones you have on the CVs page, Skills tab.',
      },
    ],
  },
]

export const SETTINGS_TABS = [
  ['general', 'General'],
  ['applications', 'Applications'],
  ['jobs', 'Jobs'],
  ['cvs', 'CVs'],
  ['network', 'Networking'],
] as const

export type SettingsTabId = (typeof SETTINGS_TABS)[number][0]

export interface SettingsGroup extends Group {
  tab: SettingsTabId
  /** A group the settings view draws with its own card instead of one control per field. */
  view?: 'cv-tailoring' | 'career-dna' | 'form-answers'
  /** `profile`: its fields are profile fields, read from and saved with the shared profile form instead of `settings.toml`. */
  store?: 'profile'
}

export const DEFAULT_SETTINGS_TAB: SettingsTabId = 'general'

/** The tab that shows the Mode card, since a mode sets only `apply.*` and `track.*` keys. */
export const MODE_TAB: SettingsTabId = 'applications'

/** A group that edits the profile: its own fields are profile fields, or its card edits profile and settings answers together. */
export const editsProfile = (group: SettingsGroup) => group.store === 'profile' || group.view === 'form-answers'

/** Whether a tab shows profile answers, so its Save saves the profile too. */
export const tabEditsProfile = (tab: SettingsTabId) => SETTINGS_GROUPS.some((group) => group.tab === tab && editsProfile(group))

export const visibleSettingsGroups = (tab: SettingsTabId, draft: Draft): SettingsGroup[] =>
  SETTINGS_GROUPS.filter((group) => group.tab === tab && (!group.when || group.when(draft)))

export function visibleSettingsTabs(draft: Draft): (typeof SETTINGS_TABS)[number][] {
  return SETTINGS_TABS.filter(([id]) => visibleSettingsGroups(id, draft).length > 0)
}

export const settingsTabLabel = (tab: SettingsTabId): string => SETTINGS_TABS.find(([id]) => id === tab)?.[1] ?? tab

export function settingsTab(section: string | null, draft: Draft): SettingsTabId {
  const shown = visibleSettingsTabs(draft).map(([id]) => id)
  return shown.find((id) => id === section) ?? DEFAULT_SETTINGS_TAB
}

export const visibleFields = (group: Group, draft: Draft) => group.fields.filter((field) => !field.when || field.when(draft))

export function withField(draft: Draft, field: Field, value: unknown): Draft {
  const next = setPath(draft, field.key, value)
  return field.after ? field.after(next, value) : next
}

export const fieldId = (formName: string, field: Field) => `${formName}-${field.key.replace(/[^A-Za-z0-9]+/g, '-')}`
