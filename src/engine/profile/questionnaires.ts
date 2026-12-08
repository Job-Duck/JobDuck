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
}

export interface Questionnaire {
  readonly questions: readonly Question[]
}

export interface CountryQuestionnaire extends Questionnaire {
  readonly country: CountryCode
}

const DOJ_IER_FAQ: QuestionSource = {
  name: 'DOJ Immigrant and Employee Rights Section FAQ',
  url: 'https://www.justice.gov/crt/iers-frequently-asked-questions-faqs',
}

const OFCCP_VEVRAA_SELF_ID: QuestionSource = {
  name: 'OFCCP VEVRAA Self-Identification Form',
  url: 'https://www.dol.gov/agencies/ofccp/vevraa/self-id-form',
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

const VETERAN_STATUS_KEY = 'apply.self_id.veteran_status'
const EEO_FROM_PROFILE = permissionsWrite('apply.eeo', 'from_profile')

const veteranChoice = (value: string, label: string, alsoWrites?: readonly QuestionWrite[]): QuestionChoice =>
  ({ value, label, answer: [permissionsWrite(VETERAN_STATUS_KEY, value)], shownWhen: 'all', alsoWrites })

export const APPLICANT_QUESTIONNAIRES: Readonly<Partial<Record<CountryCode, Questionnaire>>> = {
  US: {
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
      {
        id: 'protected_veteran',
        label: 'Protected Veteran Self-Identification',
        choices: [
          veteranChoice('veteran', 'I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERAN LISTED BELOW', [EEO_FROM_PROFILE]),
          veteranChoice('not_veteran', 'I AM NOT A PROTECTED VETERAN', [EEO_FROM_PROFILE]),
          veteranChoice('decline', 'I DO NOT WISH TO ANSWER'),
        ],
        source: OFCCP_VEVRAA_SELF_ID,
      },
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
