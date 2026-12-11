import { APPLY_ANSWERS_PREFIX } from '../../../src/engine/applications/pending-reasons'
import {
  FIELD_GROUP, PROFILE_FIELDS, isAnswered, isRequired, type FieldSpec, type FieldStores,
} from '../../../src/engine/profile/profile-fields'
import { type Draft, type Field, SETTINGS_GROUPS, STANDARD_ANSWERS_TITLE, fieldOf, visibleFields, withField } from './forms'
import { getPath } from './paths'
import { answerTarget } from './pending-groups'

export const FORM_ANSWERS_TITLE = 'Form Answers'
export const FORM_ANSWERS_HELP =
  'These are the answers your agent puts on application forms. The profile ones are the same as Profile → Work Eligibility, so a change here shows there too.'
export const FORM_ANSWERS_FORM_NAME = 'form-answers'
export const REQUIRED_BLANK = 'Required'

export type AnswerStore = 'profile' | 'permissions'

export interface FormAnswer {
  store: AnswerStore
  field: Field
  required: boolean
  read: (doc: Draft) => unknown
  write: (doc: Draft, value: unknown) => Draft
}

const ANSWERS_PATH = APPLY_ANSWERS_PREFIX.slice(0, -1)

const PROFILE_ANSWER_SPECS: readonly FieldSpec[] = PROFILE_FIELDS.filter((spec) =>
  spec.store === 'profile' && spec.group === FIELD_GROUP.eligibility && spec.skills.includes('apply'))

/** The profile's Work Eligibility fields the apply agent answers forms from, drawn like the Profile page draws them. */
export const PROFILE_ANSWER_FIELDS: readonly Field[] = PROFILE_ANSWER_SPECS.map(fieldOf)

const STANDARD_ANSWER_HELP = 'Typed into forms that ask this question.'

const STANDARD_ANSWER_FIELDS: readonly Field[] = (SETTINGS_GROUPS.find((group) => group.title === STANDARD_ANSWERS_TITLE)?.fields ?? [])
  .map((field) => ({ ...field, help: field.help ?? STANDARD_ANSWER_HELP }))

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

/** Every `[apply.answers]` key to show: the ones the schema and the apply skill name, then any other the file holds. */
export function answerSlugs(permissions: Draft): string[] {
  const stored = getPath(permissions, ANSWERS_PATH)
  const held = stored !== null && typeof stored === 'object' ? Object.keys(stored) : []
  return [...new Set([...SCHEMA_ANSWER_SLUGS, ...Object.keys(KNOWN_ANSWERS), ...held])]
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
  return { store: 'permissions', field, required: false, read: target.read, write: target.write }
}

const fieldAnswer = (store: AnswerStore, field: Field, required: boolean): FormAnswer => ({
  store,
  field,
  required,
  read: (doc) => getPath(doc, field.key),
  write: (doc, value) => withField(doc, field, value),
})

const modulesOf = (permissions: Draft): FieldStores['permissions'] => {
  const modules = permissions.modules
  return { modules: modules !== null && typeof modules === 'object' ? (modules as Record<string, boolean>) : {} }
}

/**
 * The answers the apply agent puts on forms: the profile's eligibility fields it shows (hidden the way the Profile page
 * hides them), then the standard and saved answers in `permissions.toml`.
 */
export function formAnswers(profile: Draft, permissions: Draft): FormAnswer[] {
  const stores: FieldStores = { profile, permissions: modulesOf(permissions) }
  const shown = new Set(visibleFields({ title: FIELD_GROUP.eligibility, fields: [...PROFILE_ANSWER_FIELDS] }, profile).map((field) => field.key))
  const profileAnswers = PROFILE_ANSWER_SPECS
    .map((spec, index) => ({ spec, field: PROFILE_ANSWER_FIELDS[index]! }))
    .filter(({ field }) => shown.has(field.key))
    .map(({ spec, field }) => fieldAnswer('profile', field, isRequired(spec, stores)))
  const standard = STANDARD_ANSWER_FIELDS.map((field) => fieldAnswer('permissions', field, false))
  return [...profileAnswers, ...standard, ...answerSlugs(permissions).map(savedAnswer)]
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
