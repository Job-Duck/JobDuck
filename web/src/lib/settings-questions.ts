import { formAnswers } from './form-answers'
import { type Draft, type SettingsGroup, visibleFields, visibleSettingsGroups, visibleSettingsTabs } from './forms'
import { QUIZ, quizChanges, quizOf, type Question, type Quiz } from './wizard'

/** The id of one Career DNA question, which the profile stores folded into `career_dna`, `work_modes` and `company_stages`. */
export const careerDnaKey = (question: Question) => `career_dna.${question.key}`

/** The profile with a Career DNA answer changed, written to the same fields the welcome wizard writes. */
export const withQuiz = (profile: Draft, quiz: Quiz): Draft => ({ ...profile, ...quizChanges(quizOf(profile), quiz) })

/** The question each control of a settings card edits, for the drafts it is drawn from. */
export function groupQuestionKeys(group: SettingsGroup, settings: Draft, profile: Draft): string[] {
  if (group.view === 'career-dna') return QUIZ.map(careerDnaKey)
  if (group.view === 'form-answers') return formAnswers(profile, settings).map((answer) => answer.field.key)
  return visibleFields(group, group.store === 'profile' ? profile : settings).map((field) => field.key)
}

/** Every question the Settings page shows across its tabs, for these drafts. */
export const settingsPageKeys = (settings: Draft, profile: Draft): string[] =>
  visibleSettingsTabs(settings).flatMap(([tab]) =>
    visibleSettingsGroups(tab, settings).flatMap((group) => groupQuestionKeys(group, settings, profile)))
