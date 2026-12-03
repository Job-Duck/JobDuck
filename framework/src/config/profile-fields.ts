import { SENIORITIES, WORK_MODES, type Seniority, type WorkMode } from '../posting/fields'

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
} as const
export type FieldGroup = (typeof FIELD_GROUP)[keyof typeof FIELD_GROUP]
export const FIELD_GROUPS: readonly FieldGroup[] = Object.values(FIELD_GROUP)

export interface FieldOption<V extends string = string> {
  readonly value: V
  readonly label: string
}

export interface FieldColumn {
  readonly key: string
  readonly label: string
  readonly type: 'text' | 'url'
  readonly required: boolean
  readonly placeholder: string
}

export type FieldCondition =
  | { readonly key: string; readonly equals: string | boolean }
  | { readonly key: string; readonly includesAny: readonly string[] }
  | { readonly key: string; readonly above: number }

export type FieldValue = string | number | boolean | readonly string[] | readonly Readonly<Record<string, string>>[]

export interface FieldSpec {
  readonly key: string
  readonly store: FieldStore
  readonly label: string
  readonly type: FieldType
  readonly options?: readonly FieldOption[]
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
export const EEO_MODES = ['decline', 'from_profile'] as const
export const EEO_DEFAULT = 'decline' satisfies (typeof EEO_MODES)[number]

const MATCH_STRICTNESS_OPTIONS = optionsOf(MATCH_STRICTNESS, {
  strict: 'Strict: only roles I fully meet',
  balanced: 'Balanced: a few years or skills short is fine',
  stretch: 'Stretch: apply to reach roles too',
})

const RELOCATION_OPTIONS = optionsOf(RELOCATION_CHOICES, { yes: 'Yes', no: 'No', ask: 'Ask me each time' })

const WORK_MODE_OPTIONS = optionsOf<WorkMode>(WORK_MODES, { remote: 'Remote', hybrid: 'Hybrid', onsite: 'On-Site' })

const SENIORITY_OPTIONS = optionsOf<Seniority>(SENIORITIES, {
  intern: 'Intern', entry: 'Entry', mid: 'Mid', senior: 'Senior', staff: 'Staff', principal: 'Principal',
  lead: 'Lead', manager: 'Manager', director: 'Director', executive: 'Executive',
})

const EEO_OPTIONS = optionsOf(EEO_MODES, { decline: 'Decline to answer', from_profile: 'Answer from my self-identification' })

const NO_MINIMUM = 0
const IN_PERSON_MODES: readonly WorkMode[] = ['hybrid', 'onsite']

export const PROFILE_FIELDS = [
  {
    key: 'name', store: 'profile', label: 'Full Name', type: 'text', required: false, default: '',
    skills: ['cv', 'apply'], group: FIELD_GROUP.contact, placeholder: 'As it should appear on applications',
  },
  { key: 'email', store: 'profile', label: 'Email', type: 'email', required: false, default: '', skills: ['cv', 'apply'], group: FIELD_GROUP.contact },
  { key: 'phone', store: 'profile', label: 'Phone', type: 'tel', required: false, default: '', skills: ['cv', 'apply'], group: FIELD_GROUP.contact },
  {
    key: 'location', store: 'profile', label: 'Where You Live', type: 'text', required: false, default: '',
    skills: ['cv', 'find', 'apply'], group: FIELD_GROUP.contact, placeholder: 'City, region, country',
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
    key: 'work_authorization', store: 'profile', label: 'Work Authorization', type: 'text', required: true,
    skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
    placeholder: 'In plain words, e.g. citizen, permanent resident, work visa',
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
    key: 'visa_transfer', store: 'profile', label: 'Can Transfer An Existing Visa', type: 'boolean', required: true,
    requiredFor: ['apply'], requiredWhen: { key: 'sponsorship_required', equals: true },
    skills: ['apply'], group: FIELD_GROUP.eligibility, help: 'For example an H-1B transfer to a new employer.',
  },
  {
    key: 'us_person', store: 'profile', label: 'US Person', type: 'boolean', required: true, requiredFor: ['apply'],
    skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
    help: 'A US citizen, permanent resident, refugee or asylee, as export-control (ITAR) roles require.',
  },
  {
    key: 'relocation', store: 'profile', label: 'Open To Relocating', type: 'select', options: RELOCATION_OPTIONS,
    required: true, skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
  },
  {
    key: 'relocation_locations', store: 'profile', label: 'Where You Would Relocate', type: 'strings', required: true,
    requiredWhen: { key: 'relocation', equals: 'yes' }, default: [], skills: ['find', 'apply'], group: FIELD_GROUP.eligibility,
    placeholder: 'e.g. New York, Berlin',
  },
  {
    key: 'start_date', store: 'profile', label: 'Earliest Start', type: 'text', required: true, default: '',
    skills: ['apply'], group: FIELD_GROUP.eligibility, placeholder: 'e.g. immediately, two weeks after an offer',
  },
  {
    key: 'notice_period', store: 'profile', label: 'Notice Period', type: 'text', required: false, default: '',
    skills: ['apply'], group: FIELD_GROUP.eligibility, placeholder: 'e.g. two weeks',
  },
  {
    key: 'education_level', store: 'profile', label: 'Highest Education', type: 'text', required: false, default: '',
    skills: ['cv', 'find', 'apply'], group: FIELD_GROUP.eligibility, placeholder: "e.g. Bachelor's degree",
  },
  {
    key: 'years_experience', store: 'profile', label: 'Years Of Experience', type: 'number', min: 0, required: true,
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
    key: 'locations', store: 'profile', label: 'Cities Or Regions', type: 'strings', required: true, requiredFor: ['find'],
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
    skills: ['find'], group: FIELD_GROUP.search, help: 'Job Duck opens each site in your browser on every search.',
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
    required: true, skills: ['apply'], group: FIELD_GROUP.applications,
    placeholder: 'e.g. Company website', help: 'The default answer to "How did you hear about us?"',
  },
  {
    key: 'apply.eeo', store: 'permissions', label: 'Equal Opportunity Questions', type: 'select', options: EEO_OPTIONS,
    required: false, default: EEO_DEFAULT, skills: ['apply'], group: FIELD_GROUP.applications,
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

function conditionHolds(condition: FieldCondition, stores: FieldStores): boolean {
  const value = storedValue(stores, condition.key)
  if ('equals' in condition) return value === condition.equals
  if ('includesAny' in condition) return Array.isArray(value) && condition.includesAny.some((item) => value.includes(item))
  return typeof value === 'number' && value > condition.above
}

function isRequired(field: FieldSpec, stores: FieldStores): boolean {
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
