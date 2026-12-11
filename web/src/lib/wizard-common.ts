import {
  AGREEMENT_MODES, AGREEMENT_OPTIONS, AGREEMENTS_DEFAULT, conditionHolds, fieldValue, isAnswered, PROFILE_FIELDS, type AgreementMode,
  type FieldCondition,
} from '../../../src/engine/profile/profile-fields'
import { setPath } from './paths'
import type { Permissions, ProfileFields } from './types'

export interface CommonAnswers {
  start_date?: string
  non_compete?: boolean
  government_official?: boolean
  location: string
  postal_code: string
  languages: string[]
  preferred_name: string
  pronouns: string
  sponsorship_required?: boolean
  sponsorship_required_future?: boolean
  citizenship: string[]
  work_authorization: string
  visa_type?: string
  visa_note: string
  us_person?: boolean
  relocation?: string
  relocation_locations: string[]
  agreements: AgreementMode
}

export const RESIDENCE_KEYS = ['location', 'postal_code'] as const

export const SPONSORSHIP_KEYS = ['sponsorship_required', 'sponsorship_required_future'] as const
export const ELIGIBILITY_KEYS = [
  'citizenship', 'work_authorization', 'visa_type', 'visa_note', 'us_person', 'relocation', 'relocation_locations',
] as const
const ELIGIBILITY_REQUIRED = ['citizenship', 'work_authorization', 'relocation'] as const
const ALWAYS_REQUIRED = ['start_date', 'non_compete', 'government_official', ...ELIGIBILITY_REQUIRED] as const
const PROFILE_KEYS = [
  'start_date', 'non_compete', 'government_official', ...RESIDENCE_KEYS, 'languages', 'preferred_name', 'pronouns', ...SPONSORSHIP_KEYS,
  ...ELIGIBILITY_KEYS,
] as const satisfies readonly (keyof CommonAnswers)[]
const ASKED_ORDER = ['start_date', 'non_compete', 'government_official', ...SPONSORSHIP_KEYS, ...ELIGIBILITY_KEYS] as const
const AGREEMENTS_KEY = 'apply.agreements'

export type { AgreementMode }
export const AGREEMENT_CHOICES = AGREEMENT_OPTIONS.map(({ value, label }) => [value, label] as const)

export const COMMON_COPY = {
  title: 'Common Questions',
  intro: 'Most application forms ask these. Answer them once and your agent never stops on them.',
  startDate: 'When Can You Start?',
  residence: 'Where You Live',
  languages: 'Languages You Speak',
  sponsorship: 'Visa Sponsorship',
  eligibility: 'Work Eligibility',
  agreements: 'Standard Application Agreements',
  agreementsHelp: 'The privacy policy, data processing consent and terms boxes of the application.',
} as const

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])
const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const bool = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined)
const choice = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined)

const agreementsOf = (permissions: Permissions): AgreementMode => {
  const stored = fieldValue(permissions, AGREEMENTS_KEY)
  return (AGREEMENT_MODES as readonly unknown[]).includes(stored) ? stored as AgreementMode : AGREEMENTS_DEFAULT
}

type ProfileAnswers = Omit<CommonAnswers, 'agreements'>

const profileAnswersOf = (fields: ProfileFields): ProfileAnswers => ({
  start_date: choice(fields.start_date),
  non_compete: bool(fields.non_compete),
  government_official: bool(fields.government_official),
  location: text(fields.location),
  postal_code: text(fields.postal_code),
  languages: list(fields.languages),
  preferred_name: text(fields.preferred_name),
  pronouns: text(fields.pronouns),
  sponsorship_required: bool(fields.sponsorship_required),
  sponsorship_required_future: bool(fields.sponsorship_required_future),
  citizenship: list(fields.citizenship),
  work_authorization: text(fields.work_authorization),
  visa_type: choice(fields.visa_type),
  visa_note: text(fields.visa_note),
  us_person: bool(fields.us_person),
  relocation: choice(fields.relocation),
  relocation_locations: list(fields.relocation_locations),
})

export const commonAnswersOf = (fields: ProfileFields, permissions: Permissions): CommonAnswers => ({
  ...profileAnswersOf(fields),
  agreements: agreementsOf(permissions),
})

export const asksSponsorship = (hasApplicationForm: boolean) => !hasApplicationForm

const CONDITIONALLY_REQUIRED = PROFILE_FIELDS.flatMap((spec) => {
  const condition: FieldCondition | undefined = 'requiredWhen' in spec ? spec.requiredWhen : undefined
  return spec.required && condition && (ELIGIBILITY_KEYS as readonly string[]).includes(spec.key)
    ? [{ key: spec.key as keyof CommonAnswers, condition }]
    : []
})

const NO_MODULES = { modules: {} }

export const commonDraft = (answers: CommonAnswers, countries: readonly string[]) => ({ ...answers, countries })

const holds = (condition: FieldCondition, answers: CommonAnswers, countries: readonly string[]) =>
  conditionHolds(condition, { profile: commonDraft(answers, countries), permissions: NO_MODULES })

const ON_TARGET_COUNTRIES = PROFILE_FIELDS.flatMap((spec) => {
  const condition: FieldCondition | undefined = 'requiredWhen' in spec ? spec.requiredWhen : undefined
  return condition?.key === 'countries' ? [{ key: spec.key, condition }] : []
})

const hiddenByCountries = (key: string, answers: CommonAnswers, countries: readonly string[]) =>
  ON_TARGET_COUNTRIES.some((rule) => rule.key === key && !holds(rule.condition, answers, countries))

export function commonMissing(answers: CommonAnswers, sponsorship: boolean, countries: readonly string[]): string[] {
  const required: readonly (keyof CommonAnswers)[] = sponsorship ? [...ALWAYS_REQUIRED, ...SPONSORSHIP_KEYS] : ALWAYS_REQUIRED
  const conditional = CONDITIONALLY_REQUIRED
    .filter(({ condition }) => holds(condition, answers, countries))
    .map(({ key }) => key)
  const asked = new Set<string>([...required, ...conditional])
  return ASKED_ORDER.filter((key) => asked.has(key) && !isAnswered(answers[key]))
}

const normalized = (value: unknown) => (typeof value === 'string' ? value.trim() : value)
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export function commonChanges(
  answers: CommonAnswers, stored: ProfileFields, sponsorship: boolean, countries: readonly string[],
): ProfileFields {
  const keys = PROFILE_KEYS
    .filter((key) => sponsorship || !(SPONSORSHIP_KEYS as readonly string[]).includes(key))
    .filter((key) => !hiddenByCountries(key, answers, countries))
  const before = profileAnswersOf(stored)
  const changes: ProfileFields = {}
  for (const key of keys) {
    const value = normalized(answers[key])
    if (value === undefined || same(value, normalized(before[key]))) continue
    changes[key] = value
  }
  return changes
}

export const agreementsChanged = (answers: CommonAnswers, permissions: Permissions) =>
  answers.agreements !== agreementsOf(permissions)

export const withAgreements = (permissions: Permissions, agreements: AgreementMode): Permissions =>
  setPath(permissions, AGREEMENTS_KEY, agreements)
