import { SENIORITIES, WORK_MODES, type Seniority, type WorkMode } from '../posting/fields'
import { SETTINGS_MODES } from '../permissions/modes'

const MULTI_SELECT = 'multi-select'
export const FIELD_TYPES = ['text', 'email', 'tel', 'url', 'number', 'boolean', 'select', MULTI_SELECT, 'strings', 'records'] as const
export type FieldType = (typeof FIELD_TYPES)[number]

export const FIELD_STORES = ['profile', 'permissions'] as const
export type FieldStore = (typeof FIELD_STORES)[number]

export const SKILL_MODULES = ['cv', 'find', 'apply', 'interview'] as const
export type SkillModule = (typeof SKILL_MODULES)[number]

export const FIELD_GROUP = {
  contact: 'Contact',
  eligibility: 'Work Eligibility',
  search: "What You're Looking For",
  cvFiles: 'CV Files',
  applications: 'Applications',
  background: 'Background',
  writing: 'Writing',
} as const
export type FieldGroup = (typeof FIELD_GROUP)[keyof typeof FIELD_GROUP]
export const FIELD_GROUPS: readonly FieldGroup[] = Object.values(FIELD_GROUP)

export interface FieldOption<V extends string = string> {
  readonly value: V
  readonly label: string
}

export const COLUMN_TYPES = ['text', 'url', 'strings'] as const
export type ColumnType = (typeof COLUMN_TYPES)[number]

export interface FieldColumn {
  readonly key: string
  readonly label: string
  readonly type: ColumnType
  readonly required: boolean
  readonly placeholder: string
}

export type FieldCondition =
  | { readonly key: string; readonly equals: string | boolean }
  | { readonly key: string; readonly includesAny: readonly string[] }
  | { readonly key: string; readonly includes: string }
  | { readonly key: string; readonly above: number }

export type FieldValue = string | number | boolean | readonly string[] | readonly Readonly<Record<string, string | readonly string[]>>[]

export interface FieldSpec {
  readonly key: string
  readonly store: FieldStore
  readonly label: string
  readonly type: FieldType
  readonly options?: readonly FieldOption[]
  readonly legacyText?: boolean
  readonly columns?: readonly FieldColumn[]
  readonly min?: number
  readonly required: boolean
  readonly requiredFor?: readonly SkillModule[]
  readonly requiredWhen?: FieldCondition
  readonly default?: FieldValue
  readonly skills: readonly SkillModule[]
  readonly group: FieldGroup
  readonly placeholder?: string
  readonly help?: string
}

const optionsOf = <V extends string>(values: readonly V[], labels: Record<V, string>): readonly FieldOption<V>[] =>
  values.map((value) => ({ value, label: labels[value] }))

export const MATCH_STRICTNESS = ['strict', 'balanced', 'stretch'] as const
export const RELOCATION_CHOICES = ['yes', 'no', 'ask'] as const
export const START_DATES = ['immediately', '2_weeks', '1_month', '2_plus_months'] as const
export const EEO_MODES = ['decline', 'from_profile'] as const
export const EEO_DEFAULT = SETTINGS_MODES.full_auto.apply.eeo satisfies (typeof EEO_MODES)[number]
export const AGREEMENT_MODES = ['accept', 'ask'] as const
export type AgreementMode = (typeof AGREEMENT_MODES)[number]
export const AGREEMENTS_DEFAULT = SETTINGS_MODES.full_auto.apply.agreements satisfies AgreementMode

const MATCH_STRICTNESS_OPTIONS = optionsOf(MATCH_STRICTNESS, {
  strict: 'Strict: only roles I fully meet',
  balanced: 'Balanced: a few years or skills short is fine',
  stretch: 'Stretch: apply to reach roles too',
})

const RELOCATION_OPTIONS = optionsOf(RELOCATION_CHOICES, { yes: 'Yes', no: 'No', ask: 'Ask me each time' })

export const VISA_TYPES = [
  'none_needed', 'h1b', 'h1b_transfer', 'f1_opt', 'f1_stem_opt', 'o1', 'tn', 'l1', 'green_card_pending', 'other',
] as const

const VISA_TYPE_OPTIONS = optionsOf(VISA_TYPES, {
  none_needed: 'None Needed',
  h1b: 'H-1B',
  h1b_transfer: 'H-1B Transfer',
  f1_opt: 'F-1 OPT',
  f1_stem_opt: 'F-1 STEM OPT',
  o1: 'O-1',
  tn: 'TN',
  l1: 'L-1',
  green_card_pending: 'Green Card Pending',
  other: 'Other',
})

const START_DATE_OPTIONS = optionsOf(START_DATES, {
  immediately: 'Immediately', '2_weeks': '2 Weeks', '1_month': '1 Month', '2_plus_months': '2+ Months',
})

const WORK_MODE_OPTIONS = optionsOf<WorkMode>(WORK_MODES, { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-Site' })

const SENIORITY_OPTIONS = optionsOf<Seniority>(SENIORITIES, {
  intern: 'Intern', entry: 'Entry', mid: 'Mid', senior: 'Senior', staff: 'Staff', principal: 'Principal',
  lead: 'Lead', manager: 'Manager', director: 'Director', executive: 'Executive',
})

export const EEO_OPTIONS = optionsOf(EEO_MODES, { decline: 'Decline to answer', from_profile: 'Answer from my self-identification' })

export const AGREEMENT_OPTIONS = optionsOf(AGREEMENT_MODES, { accept: 'Your Agent Accepts Them', ask: 'Ask Me Each Time' })

const NO_MINIMUM = 0

const textColumn = <K extends string>(key: K, label: string, placeholder: string, required = false) =>
  ({ key, label, type: 'text', required, placeholder }) as const satisfies FieldColumn
const listColumn = <K extends string>(key: K, label: string, placeholder: string) =>
  ({ key, label, type: 'strings', required: false, placeholder }) as const satisfies FieldColumn
const BULLETS_COLUMN = listColumn('bullets', 'Highlights', 'One result per line, with real numbers')
const IN_PERSON_MODES: readonly WorkMode[] = ['hybrid', 'onsite']

export const PROFILE_FIELDS = [
  {
    key: 'name', store: 'profile', label: 'Full Name', type: 'text', required: false, default: '',
    skills: ['cv', 'apply'], group: FIELD_GROUP.contact, placeholder: 'As it should appear on applications',
  },
  {
    key: 'middle_name', store: 'profile', label: 'Middle Name', type: 'text', required: false, default: '',
    skills: ['apply'], group: FIELD_GROUP.contact, placeholder: 'Leave blank if you have none',
  },
  {
    key: 'preferred_name', store: 'profile', label: 'Preferred Name', type: 'text', required: false, default: '',
    skills: ['apply'], group: FIELD_GROUP.contact, placeholder: 'Only if it differs from your full name',
  },
  {
    key: 'pronouns', store: 'profile', label: 'Pronouns', type: 'text', required: false, default: '',
    skills: ['apply'], group: FIELD_GROUP.contact, placeholder: 'e.g. she/her',
  },
  { key: 'email', store: 'profile', label: 'Email', type: 'email', required: false, default: '', skills: ['cv', 'apply'], group: FIELD_GROUP.contact },
  { key: 'phone', store: 'profile', label: 'Phone', type: 'tel', required: false, default: '', skills: ['cv', 'apply'], group: FIELD_GROUP.contact },
  {
    key: 'location', store: 'profile', label: 'Where You Live', type: 'text', required: false, default: '',
    skills: ['cv', 'find', 'apply'], group: FIELD_GROUP.contact, placeholder: 'City, region, country',
  },
  {
    key: 'postal_code', store: 'profile', label: 'ZIP or Postal Code', type: 'text', required: false, default: '',
    skills: ['apply'], group: FIELD_GROUP.contact,
  },
  {
    key: 'links.linkedin', store: 'profile', label: 'LinkedIn', type: 'url', required: false, default: '',
    skills: ['cv', 'apply'], group: FIELD_GROUP.contact, placeholder: 'https://www.linkedin.com/in/…',
  },
  {
    key: 'links.github', store: 'profile', label: 'GitHub', type: 'url', required: false, default: '',
    skills: ['cv', 'apply'], group: FIELD_GROUP.contact, placeholder: 'https://github.com/…',
  },
  {
    key: 'links.portfolio', store: 'profile', label: 'Portfolio Or Website', type: 'url', required: false, default: '',
    skills: ['cv', 'apply'], group: FIELD_GROUP.contact, placeholder: 'https://…',
  },
  {
    key: 'citizenship', store: 'profile', label: 'Citizenship', type: 'strings', required: true, default: [],
    skills: ['find', 'apply'], group: FIELD_GROUP.eligibility, placeholder: 'ISO codes, e.g. CA',
    help: 'Every country whose citizenship you hold; a dual citizen lists both.',
  },
  {
    key: 'work_authorization', store: 'profile', label: 'Work Authorization', type: 'text', required: true,
    skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
    placeholder: 'e.g. US: H-1B, needs sponsorship; Canada: citizen',
    help: 'Your right to work in each country you search, named country by country.',
  },
  {
    key: 'us_work_authorized', store: 'profile', label: 'Legal Right To Work In The United States', type: 'boolean',
    required: false, skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
    help: 'Asked as worded in the DOJ Immigrant and Employee Rights Section FAQ.',
  },
  {
    key: 'sponsorship_required', store: 'profile', label: 'Needs Visa Sponsorship Now', type: 'boolean', required: true,
    skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
    help: 'Whether you need an employer to sponsor a visa to start this job.',
  },
  {
    key: 'sponsorship_required_future', store: 'profile', label: 'Will Need Visa Sponsorship Later', type: 'boolean',
    required: true, skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
    help: 'Whether you will need sponsorship in the future, e.g. when a student or temporary visa ends.',
  },
  {
    key: 'visa_type', store: 'profile', label: 'Visa Type', type: 'select', options: VISA_TYPE_OPTIONS, required: true,
    requiredWhen: { key: 'sponsorship_required', equals: true }, skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
    help: 'The visa you hold or will work on. Required when you need sponsorship now.',
  },
  {
    key: 'visa_note', store: 'profile', label: 'Visa Note', type: 'text', required: false, default: '',
    skills: ['apply'], group: FIELD_GROUP.eligibility, placeholder: 'e.g. OPT ends 2027-06; cap-exempt employers only',
    help: 'Anything a form may ask about your visa that the type does not say, such as an end date.',
  },
  {
    key: 'us_person', store: 'profile', label: 'US Person', type: 'boolean', required: true,
    requiredWhen: { key: 'countries', includes: 'US' }, skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
    help: 'A US citizen, permanent resident, refugee or asylee, as export-control (ITAR) roles require.',
  },
  {
    key: 'relocation', store: 'profile', label: 'Open To Relocating', type: 'select', options: RELOCATION_OPTIONS,
    required: true, skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
  },
  {
    key: 'relocation_locations', store: 'profile', label: 'Where You Would Relocate', type: 'strings', required: false,
    requiredWhen: { key: 'relocation', equals: 'yes' }, default: [], skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
    placeholder: 'e.g. New York, Berlin',
  },
  {
    key: 'start_date', store: 'profile', label: 'Earliest Start', type: 'select', options: START_DATE_OPTIONS,
    legacyText: true, required: true, skills: ['apply'], group: FIELD_GROUP.eligibility,
  },
  {
    key: 'notice_period', store: 'profile', label: 'Notice Period', type: 'text', required: false, default: '',
    skills: ['apply'], group: FIELD_GROUP.eligibility, placeholder: 'e.g. two weeks',
  },
  {
    key: 'non_compete', store: 'profile', label: 'Bound By A Non-Compete or Non-Solicitation Agreement', type: 'boolean',
    required: true, skills: ['apply'], group: FIELD_GROUP.eligibility,
    help: 'Whether an agreement with a current or past employer limits where you may work or whom you may approach.',
  },
  {
    key: 'government_official', store: 'profile', label: 'You Or A Close Relative Is A Government Official', type: 'boolean',
    required: true, skills: ['apply'], group: FIELD_GROUP.eligibility,
    help: 'Now or in the past: a public official, an employee of a government body or state-owned company, or a political party official.',
  },
  {
    key: 'education_level', store: 'profile', label: 'Highest Education', type: 'text', required: false, default: '',
    skills: ['cv', 'find', 'apply'], group: FIELD_GROUP.eligibility, placeholder: "e.g. Bachelor's degree",
  },
  {
    key: 'languages', store: 'profile', label: 'Languages', type: 'strings', required: false, default: [],
    skills: ['cv', 'apply'], group: FIELD_GROUP.eligibility, placeholder: 'e.g. English, Spanish',
  },
  {
    key: 'years_experience', store: 'profile', label: 'Years Of Experience', type: 'number', min: 0, required: false,
    skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
  },
  {
    key: 'target_titles', store: 'profile', label: 'Target Titles', type: 'strings', required: false, default: [],
    skills: ['cv', 'find'], group: FIELD_GROUP.search, placeholder: 'e.g. Software Engineer',
  },
  {
    key: 'seniority', store: 'profile', label: 'Seniority', type: MULTI_SELECT, options: SENIORITY_OPTIONS,
    required: false, default: [], skills: ['find'], group: FIELD_GROUP.search,
  },
  {
    key: 'match_strictness', store: 'profile', label: 'How Closely Jobs Must Match', type: 'select',
    options: MATCH_STRICTNESS_OPTIONS, required: false, default: 'balanced', skills: ['find'], group: FIELD_GROUP.search,
  },
  {
    key: 'work_modes', store: 'profile', label: 'Work Modes', type: MULTI_SELECT, options: WORK_MODE_OPTIONS,
    required: true, requiredFor: ['find'], default: [], skills: ['find'], group: FIELD_GROUP.search,
  },
  {
    key: 'countries', store: 'profile', label: 'Countries', type: 'strings', required: true, requiredFor: ['find'],
    default: [], skills: ['find'], group: FIELD_GROUP.search, placeholder: 'ISO codes, e.g. US',
  },
  {
    key: 'locations', store: 'profile', label: 'Cities or Regions', type: 'strings', required: true, requiredFor: ['find'],
    requiredWhen: { key: 'work_modes', includesAny: IN_PERSON_MODES }, default: [], skills: ['find'],
    group: FIELD_GROUP.search,
  },
  {
    key: 'pay_floor', store: 'profile', label: 'Minimum Annual Salary (Base)', type: 'number', min: 0, required: true,
    requiredFor: ['find'], skills: ['find'], group: FIELD_GROUP.search,
    help: 'Postings that pay less are skipped. Enter 0 for no minimum.',
  },
  {
    key: 'currency', store: 'profile', label: 'Currency', type: 'text', required: true, requiredFor: ['find'],
    requiredWhen: { key: 'pay_floor', above: NO_MINIMUM }, default: '', skills: ['find'],
    group: FIELD_GROUP.search, placeholder: 'e.g. USD',
  },
  {
    key: 'company_stages', store: 'profile', label: 'Company Stages', type: 'strings', required: false, default: [],
    skills: ['find'], group: FIELD_GROUP.search,
  },
  {
    key: 'deal_breakers', store: 'profile', label: 'Deal-Breakers', type: 'strings', required: false, default: [],
    skills: ['find'], group: FIELD_GROUP.search, placeholder: 'e.g. on-call rotation',
  },
  {
    key: 'skip_companies', store: 'profile', label: 'Companies To Skip', type: 'strings', required: false, default: [],
    skills: ['find', 'apply'], group: FIELD_GROUP.search,
  },
  {
    key: 'job_sites', store: 'profile', label: 'Job Sites', type: 'records', required: false, default: [],
    columns: [
      { key: 'url', label: 'Site URL', type: 'url', required: true, placeholder: 'https://jobs.example.com/search' },
      { key: 'note', label: 'Note', type: 'text', required: false, placeholder: 'Optional, e.g. filter to remote' },
    ],
    skills: ['find'], group: FIELD_GROUP.search, help: 'Job Duck opens each site in your browser on every search. Add your own saved search pages here (a URL with filters); whole job boards to search go in Settings, on the Jobs tab under Job Sites.',
  },
  {
    key: 'cv_files', store: 'profile', label: 'CV Files', type: 'records', required: false, default: [],
    columns: [
      { key: 'match', label: 'Job Title Pattern', type: 'text', required: true, placeholder: 'Job title pattern, e.g. engineer' },
      { key: 'path', label: 'File Path', type: 'text', required: true, placeholder: 'Absolute path to the PDF' },
    ],
    skills: ['apply'], group: FIELD_GROUP.cvFiles,
    help: 'Stock CVs the apply skill uploads. The first whose pattern matches the job title is used.',
  },
  {
    key: 'apply.answers.heard_about_us', store: 'permissions', label: 'How You Heard About Us', type: 'text',
    required: false, skills: ['apply'], group: FIELD_GROUP.applications,
    placeholder: 'e.g. Company website', help: 'The default answer to "How did you hear about us?"',
  },
  {
    key: 'apply.eeo', store: 'permissions', label: 'Equal Opportunity Questions', type: 'select', options: EEO_OPTIONS,
    required: false, default: EEO_DEFAULT, skills: ['apply'], group: FIELD_GROUP.applications,
  },
  {
    key: 'apply.agreements', store: 'permissions', label: 'Standard Application Agreements', type: 'select',
    options: AGREEMENT_OPTIONS, required: false, default: AGREEMENTS_DEFAULT, skills: ['apply'], group: FIELD_GROUP.applications,
    help: 'The privacy policy, data processing consent and terms boxes that most application forms ask you to accept.',
  },
  {
    key: 'summary', store: 'profile', label: 'Summary', type: 'text', required: false, default: '',
    skills: ['cv', 'apply', 'interview'], group: FIELD_GROUP.background,
    placeholder: 'Two or three sentences on who you are and what you want next',
  },
  {
    key: 'career_dna', store: 'profile', label: 'Career DNA', type: 'text', required: false, default: '',
    skills: ['find'], group: FIELD_GROUP.background,
    help: 'Your answers to the setup quiz: how you like to build, the company and team you fit, and what drives you.',
  },
  {
    key: 'experience', store: 'profile', label: 'Experience', type: 'records', required: false, default: [],
    columns: [
      textColumn('title', 'Title', 'e.g. Software Engineer', true),
      textColumn('company', 'Company', 'Employer'),
      textColumn('location', 'Location', 'City, region or remote'),
      textColumn('start', 'Start', 'e.g. 2021-03'),
      textColumn('end', 'End', 'e.g. 2024-06, or present'),
      BULLETS_COLUMN,
    ],
    skills: ['cv', 'apply', 'interview'], group: FIELD_GROUP.background, help: 'One entry per role, newest first.',
  },
  {
    key: 'projects', store: 'profile', label: 'Projects', type: 'records', required: false, default: [],
    columns: [
      textColumn('name', 'Name', 'Project name', true),
      textColumn('description', 'Description', 'What it is'),
      listColumn('stack', 'Stack', 'Languages, frameworks and tools'),
      BULLETS_COLUMN,
    ],
    skills: ['cv', 'apply', 'interview'], group: FIELD_GROUP.background,
    help: 'Independent or side projects: what it is, the stack, and a measurable outcome.',
  },
  {
    key: 'education', store: 'profile', label: 'Education', type: 'records', required: false, default: [],
    columns: [
      textColumn('degree', 'Degree', "e.g. Bachelor's in Computer Science", true),
      textColumn('institution', 'Institution', 'School or university'),
      textColumn('start', 'Start', 'e.g. 2015'),
      textColumn('end', 'End', 'e.g. 2019'),
      textColumn('gpa', 'GPA', 'e.g. 3.8/4.0'),
    ],
    skills: ['cv', 'apply'], group: FIELD_GROUP.background,
  },
  {
    key: 'skills', store: 'profile', label: 'Skills', type: 'strings', required: false, default: [],
    skills: ['cv', 'find', 'apply'], group: FIELD_GROUP.background, placeholder: 'e.g. TypeScript',
  },
  {
    key: 'writing_style', store: 'profile', label: 'Writing Style', type: 'text', required: false, default: '',
    skills: ['cv', 'apply'], group: FIELD_GROUP.writing,
    help: 'How cover letters and free-text answers should sound: tone, length, words to avoid.',
  },
  {
    key: 'fixed_facts', store: 'profile', label: 'Facts Never To Change', type: 'strings', required: false, default: [],
    skills: ['cv', 'apply'], group: FIELD_GROUP.writing,
    help: 'Titles, dates, numbers and names the agent must copy exactly and never reword.',
  },
] as const satisfies readonly FieldSpec[]

export type ProfileFieldSpec = Extract<(typeof PROFILE_FIELDS)[number], { store: 'profile' }>

export interface MissingField {
  key: string
  label: string
  type: FieldType
  options?: readonly FieldOption[]
  help?: string
  skills: readonly SkillModule[]
}

export interface FieldStores {
  profile: object
  permissions: { modules: Readonly<Record<string, boolean>> }
}

const FIELDS: readonly FieldSpec[] = PROFILE_FIELDS

export function fieldValue(root: unknown, key: string): unknown {
  let node = root
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return undefined
    node = (node as Record<string, unknown>)[part]
  }
  return node
}

export function isAnswered(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim() !== ''
  if (Array.isArray(value)) return value.length > 0
  return true
}

function storedValue(stores: FieldStores, key: string): unknown {
  const store = FIELDS.find((field) => field.key === key)?.store ?? 'profile'
  return fieldValue(stores[store], key)
}

export function conditionHolds(condition: FieldCondition, stores: FieldStores): boolean {
  const value = storedValue(stores, condition.key)
  if ('equals' in condition) return value === condition.equals
  if ('includesAny' in condition) return Array.isArray(value) && condition.includesAny.some((item) => value.includes(item))
  if ('includes' in condition) return Array.isArray(value) && value.includes(condition.includes)
  return typeof value === 'number' && value > condition.above
}

export function isRequired(field: FieldSpec, stores: FieldStores): boolean {
  if (!field.required) return false
  const modules = field.requiredFor ?? field.skills
  if (!modules.some((module) => stores.permissions.modules[module] === true)) return false
  return field.requiredWhen === undefined || conditionHolds(field.requiredWhen, stores)
}

export function missingFields(profile: FieldStores['profile'], permissions: FieldStores['permissions']): MissingField[] {
  const stores = { profile, permissions }
  return FIELDS
    .filter((field) => isRequired(field, stores) && !isAnswered(fieldValue(stores[field.store], field.key)))
    .map(({ key, label, type, options, help, skills }) => ({ key, label, type, options, help, skills }))
}

export * from './questionnaires'
