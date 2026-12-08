import type { FieldStore } from './profile-fields'

export type CountryCode = string

export interface QuestionWrite {
  readonly store: FieldStore
  readonly key: string
  readonly value: string | boolean
}

export interface QuestionChoice {
  readonly value: string
  readonly label: string
  readonly answer: readonly QuestionWrite[]
  readonly shownWhen: 'all' | 'any'
  readonly alsoWrites?: readonly QuestionWrite[]
}

export interface QuestionSource {
  readonly name: string
  readonly url: string
}

export interface Question {
  readonly id: string
  readonly label: string
  readonly choices: readonly QuestionChoice[]
  readonly source: QuestionSource
  /** Voluntary self-identification: shown under the privacy banner, its decline choice standing until answered. */
  readonly voluntary?: { readonly declineChoice: string }
}

export interface Questionnaire {
  /** The country's name in the page title, as in "US Application Form". */
  readonly name: string
  readonly questions: readonly Question[]
}

export interface CountryQuestionnaire extends Questionnaire {
  readonly country: CountryCode
}

const DOJ_IER_FAQ: QuestionSource = {
  name: 'DOJ Immigrant and Employee Rights Section FAQ',
  url: 'https://www.justice.gov/crt/iers-frequently-asked-questions-faqs',
}

const GREENHOUSE_EEOC: QuestionSource = {
  name: 'Greenhouse job board API, EEOC compliance section',
  url: 'https://boards-api.greenhouse.io/v1/boards/{board}/jobs/{id}?questions=true',
}

const SAMSARA_GREENHOUSE_DEMOGRAPHICS: QuestionSource = {
  name: 'Samsara Greenhouse demographic questions form',
  url: 'https://boards-api.greenhouse.io/v1/boards/samsara/jobs/{id}?questions=true',
}

const profileWrite = (key: string, value: boolean): QuestionWrite => ({ store: 'profile', key, value })
const permissionsWrite = (key: string, value: string): QuestionWrite => ({ store: 'permissions', key, value })

function yesNo(key: string | readonly string[]): QuestionChoice[] {
  const keys = typeof key === 'string' ? [key] : key
  return [
    { value: 'yes', label: 'Yes', answer: keys.map((k) => profileWrite(k, true)), shownWhen: 'any' },
    { value: 'no', label: 'No', answer: keys.map((k) => profileWrite(k, false)), shownWhen: 'all' },
  ]
}

export const SELF_ID_DECLINE = 'decline'
const EEO_FROM_PROFILE = permissionsWrite('apply.eeo', 'from_profile')

type ChoiceLabels = readonly (readonly [value: string, label: string])[]

function selfIdQuestion(id: string, label: string, selfIdKey: string, choices: ChoiceLabels, source: QuestionSource): Question {
  const key = `apply.self_id.${selfIdKey}`
  return {
    id,
    label,
    choices: choices.map(([value, choiceLabel]) => ({
      value,
      label: choiceLabel,
      answer: [permissionsWrite(key, value)],
      shownWhen: 'all',
      alsoWrites: value === SELF_ID_DECLINE ? undefined : [EEO_FROM_PROFILE],
    })),
    source,
    voluntary: { declineChoice: SELF_ID_DECLINE },
  }
}

export const APPLICANT_QUESTIONNAIRES: Readonly<Partial<Record<CountryCode, Questionnaire>>> = {
  US: {
    name: 'US',
    questions: [
      {
        id: 'legal_right_to_work',
        label: 'Do You Have the Legal Right to Work in the United States?',
        choices: yesNo('us_work_authorized'),
        source: DOJ_IER_FAQ,
      },
      {
        id: 'visa_sponsorship',
        label: 'Will You Need Sponsorship for an Employment Visa?',
        choices: yesNo(['sponsorship_required', 'sponsorship_required_future']),
        source: DOJ_IER_FAQ,
      },
      selfIdQuestion('gender', 'Gender', 'gender', [
        ['male', 'Male'],
        ['female', 'Female'],
        [SELF_ID_DECLINE, 'Decline To Self Identify'],
      ], GREENHOUSE_EEOC),
      selfIdQuestion('race', 'Race', 'race', [
        ['american_indian_or_alaskan_native', 'American Indian or Alaskan Native'],
        ['asian', 'Asian'],
        ['black_or_african_american', 'Black or African American'],
        ['hispanic_or_latino', 'Hispanic or Latino'],
        ['native_hawaiian_or_other_pacific_islander', 'Native Hawaiian or Other Pacific Islander'],
        ['white', 'White'],
        ['two_or_more_races', 'Two or More Races'],
        [SELF_ID_DECLINE, 'Decline To Self Identify'],
      ], GREENHOUSE_EEOC),
      selfIdQuestion('protected_veteran', 'Veteran Status', 'veteran_status', [
        ['veteran', 'I identify as one or more of the classifications of a protected veteran'],
        ['not_veteran', 'I am not a protected veteran'],
        [SELF_ID_DECLINE, "I don't wish to answer"],
      ], GREENHOUSE_EEOC),
      selfIdQuestion('disability', 'Disability', 'disability_status', [
        ['yes', 'Yes, I have a disability (or previously had a disability)'],
        ['no', "No, I don't have a disability"],
        [SELF_ID_DECLINE, "I don't wish to answer"],
      ], SAMSARA_GREENHOUSE_DEMOGRAPHICS),
    ],
  },
}

export const questionnaireFor = (country: CountryCode): Questionnaire | undefined => APPLICANT_QUESTIONNAIRES[country]

export const questionnairesFor = (countries: readonly CountryCode[]): CountryQuestionnaire[] =>
  [...new Set(countries)].flatMap((country) => {
    const questionnaire = questionnaireFor(country)
    return questionnaire ? [{ country, ...questionnaire }] : []
  })

export function questionFor(country: CountryCode, id: string): Question | undefined {
  return questionnaireFor(country)?.questions.find((question) => question.id === id)
}

export const applicationFormTitle = (questionnaires: readonly Questionnaire[]): string =>
  `${questionnaires.map((questionnaire) => questionnaire.name).join(' and ')} Application Form`
