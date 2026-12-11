import { APPLY_ANSWERS_PREFIX } from '../../../src/engine/applications/pending-reasons'
import {
  FIELD_GROUP, PROFILE_FIELDS, isAnswered, isRequired, type FieldSpec, type FieldStores,
} from '../../../src/engine/profile/profile-fields'
import {
  type Draft, type Field, FORM_ANSWERS_TITLE, SAVED_ANSWERS_KEY, SETTINGS_GROUPS, fieldOf, visibleFields, withField,
} from './forms'
import { getPath, setPath } from './paths'
import { answerTarget } from './pending-groups'
import { COMMON_PROFILE_KEYS } from './wizard-common'

const FORM_ANSWERS_GROUP = SETTINGS_GROUPS.find((group) => group.view === 'form-answers')!

export { FORM_ANSWERS_TITLE }
export const FORM_ANSWERS_HELP = FORM_ANSWERS_GROUP.help ?? ''
export const REQUIRED_BLANK = 'Required'

export type AnswerStore = 'profile' | 'settings'

export interface FormAnswer {
  store: AnswerStore
  field: Field
  required: boolean
  read: (doc: Draft) => unknown
  write: (doc: Draft, value: unknown) => Draft
}

const COMMON_KEYS: readonly string[] = COMMON_PROFILE_KEYS

const PROFILE_ANSWER_SPECS: readonly FieldSpec[] = PROFILE_FIELDS.filter((spec) => spec.store === 'profile'
  && ((spec.group === FIELD_GROUP.eligibility && spec.skills.includes('apply')) || COMMON_KEYS.includes(spec.key)))

/**
 * The profile fields the apply agent answers forms from: Work Eligibility, and the welcome wizard's Common Questions,
 * drawn like the Profile page draws them.
 */
export const PROFILE_ANSWER_FIELDS: readonly Field[] = PROFILE_ANSWER_SPECS.map(fieldOf)

/** `[apply.answers]` entries the apply skill always looks for, beside those the field schema names. */
const KNOWN_ANSWERS: Readonly<Record<string, Pick<Field, 'label' | 'help' | 'placeholder'>>> = {
  sponsorship_detail: {
    label: 'Sponsorship Details',
    help: 'What forms that ask about visa sponsorship should be told beyond yes or no.',
    placeholder: 'e.g. I will need H-1B sponsorship from 2027',
  },
}

const SCHEMA_ANSWER_SLUGS = PROFILE_FIELDS
  .filter((spec) => spec.key.startsWith(APPLY_ANSWERS_PREFIX))
  .map((spec) => spec.key.slice(APPLY_ANSWERS_PREFIX.length))

const titleCase = (slug: string) => slug.split(/[_\s-]+/).filter(Boolean)
  .map((word) => word[0]!.toUpperCase() + word.slice(1)).join(' ')

/** The `[apply.answers]` keys shown each with its own field: the ones the schema and the apply skill name. */
export const answerSlugs = (): string[] => [...new Set([...SCHEMA_ANSWER_SLUGS, ...Object.keys(KNOWN_ANSWERS)])]

const savedAnswersOf = (settings: Draft): Record<string, unknown> => {
  const stored = getPath(settings, SAVED_ANSWERS_KEY)
  return stored !== null && typeof stored === 'object' ? (stored as Record<string, unknown>) : {}
}

const isNamedSlug = (slug: string) => answerSlugs().includes(slug)

/** Every other `[apply.answers]` entry the file holds, edited together as question and answer rows. */
export const otherAnswers = (settings: Draft): Record<string, unknown> =>
  Object.fromEntries(Object.entries(savedAnswersOf(settings)).filter(([slug]) => !isNamedSlug(slug)))

function withOtherAnswers(settings: Draft, value: unknown): Draft {
  const rows = value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const named = Object.fromEntries(Object.entries(savedAnswersOf(settings)).filter(([slug]) => isNamedSlug(slug)))
  return setPath(settings, SAVED_ANSWERS_KEY, { ...named, ...Object.fromEntries(Object.entries(rows).filter(([slug]) => !isNamedSlug(slug))) })
}

function savedAnswer(slug: string): FormAnswer {
  const target = answerTarget(`${APPLY_ANSWERS_PREFIX}${slug}`)
  const known = KNOWN_ANSWERS[slug]
  const field: Field = {
    ...target.field,
    type: 'text',
    wide: true,
    label: known?.label ?? (target.field.label === slug ? titleCase(slug) : target.field.label),
    help: known?.help ?? target.field.help,
    placeholder: known?.placeholder ?? target.field.placeholder,
  }
  return { store: 'settings', field, required: false, read: target.read, write: target.write }
}

const fieldAnswer = (store: AnswerStore, field: Field, required: boolean): FormAnswer => ({
  store,
  field,
  required,
  read: (doc) => getPath(doc, field.key),
  write: (doc, value) => withField(doc, field, value),
})

const modulesOf = (settings: Draft): FieldStores['settings'] => {
  const modules = settings.modules
  return { modules: modules !== null && typeof modules === 'object' ? (modules as Record<string, boolean>) : {} }
}

const settingsAnswers = (field: Field): FormAnswer[] => field.key === SAVED_ANSWERS_KEY
  ? [
    ...answerSlugs().map(savedAnswer),
    { store: 'settings', field, required: false, read: otherAnswers, write: withOtherAnswers },
  ]
  : [fieldAnswer('settings', field, false)]

/**
 * The answers the apply agent puts on forms: the profile fields it shows (hidden the way the Profile page hides them),
 * then the agreements, self-identification, standard and saved answers in `settings.toml`.
 */
export function formAnswers(profile: Draft, settings: Draft): FormAnswer[] {
  const stores: FieldStores = { profile, settings: modulesOf(settings) }
  const shown = new Set(visibleFields({ title: FORM_ANSWERS_TITLE, fields: [...PROFILE_ANSWER_FIELDS] }, profile).map((field) => field.key))
  const profileAnswers = PROFILE_ANSWER_SPECS
    .map((spec, index) => ({ spec, field: PROFILE_ANSWER_FIELDS[index]! }))
    .filter(({ field }) => shown.has(field.key))
    .map(({ spec, field }) => fieldAnswer('profile', field, isRequired(spec, stores)))
  return [...profileAnswers, ...visibleFields(FORM_ANSWERS_GROUP, settings).flatMap(settingsAnswers)]
}

export const isBlankRequired = (answer: FormAnswer, doc: Draft) => answer.required && !isAnswered(answer.read(doc))

interface Savable {
  dirty: boolean
  save: () => Promise<void>
}

/** Saves each dirty form in turn, the first alone when none is dirty, so Save always confirms the settings. */
export async function saveDirty(forms: readonly [Savable, ...Savable[]]): Promise<void> {
  const dirty = forms.filter((form) => form.dirty)
  for (const form of dirty.length > 0 ? dirty : [forms[0]]) await form.save()
}
