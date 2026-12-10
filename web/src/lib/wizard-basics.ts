import {
  applicationFormTitle, fieldValue, isAnswered, questionnairesFor,
  type CountryQuestionnaire, type FieldStores, type Question, type QuestionChoice, type QuestionWrite,
} from '../../../src/engine/profile/profile-fields'
import { targetCountries } from './locations'
import { sameValue, setPath } from './paths'
import type { Permissions, PermissionsView, ProfileView } from './types'

export type { CountryQuestionnaire, Question }
export { applicationFormTitle }

export interface BasicsStores extends FieldStores {
  profile: Record<string, unknown>
}

export const basicsQuestionnaires = (locations: readonly string[]): CountryQuestionnaire[] =>
  questionnairesFor(targetCountries(locations))

const holds = (stores: FieldStores, write: QuestionWrite) => fieldValue(stores[write.store], write.key) === write.value

const shown = (stores: FieldStores, choice: QuestionChoice) =>
  choice.shownWhen === 'any' ? choice.answer.some((write) => holds(stores, write)) : choice.answer.every((write) => holds(stores, write))

export const answerOf = (stores: FieldStores, question: Question): string | undefined =>
  question.choices.find((choice) => shown(stores, choice))?.value ?? question.voluntary?.declineChoice

export const isVoluntary = (question: Question) => question.voluntary !== undefined

export const SELF_ID_BANNER = 'These questions are voluntary. Job Duck never sends or shares your answers: they stay on this computer, '
  + 'and your agent uses them only to fill in the same questions on job applications.'

export function withAnswer<S extends BasicsStores>(stores: S, question: Question, value: string): S {
  const choice = question.choices.find((option) => option.value === value)
  if (!choice) return stores
  return [...choice.answer, ...(choice.alsoWrites ?? [])].reduce<S>(
    (next, write) => ({ ...next, [write.store]: setPath(next[write.store], write.key, write.value) }),
    stores,
  )
}

export function profileChanges(
  questionnaires: readonly CountryQuestionnaire[], initial: BasicsStores, current: BasicsStores,
): Record<string, unknown> {
  let changes: Record<string, unknown> = {}
  for (const write of questionnaires.flatMap((questionnaire) => questionnaire.questions)
    .flatMap((question) => question.choices)
    .flatMap((choice) => [...choice.answer, ...(choice.alsoWrites ?? [])])) {
    const value = fieldValue(current.profile, write.key)
    const unchanged = sameValue(value, fieldValue(initial.profile, write.key))
    if (write.store === 'profile' && isAnswered(value) && !unchanged) changes = setPath(changes, write.key, value)
  }
  return changes
}

export interface BasicsRevisions {
  savedPermissions: Permissions
  permissionsRevision: string
  profileRevision: string
}

export const BASICS_CONFLICT_MESSAGE =
  'This changed elsewhere since you opened it, perhaps by your agent. Press Continue again to save your answers over the latest.'

export const latestRevisions = (profile: ProfileView, permissions: PermissionsView): BasicsRevisions => ({
  savedPermissions: permissions.permissions,
  permissionsRevision: permissions.revision,
  profileRevision: profile.revision,
})

export const permissionsChanged = (initial: FieldStores, current: FieldStores) =>
  JSON.stringify(initial.permissions) !== JSON.stringify(current.permissions)
