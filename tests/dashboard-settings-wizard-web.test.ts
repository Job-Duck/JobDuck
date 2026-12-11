import { describe, expect, test } from 'bun:test'
import { APPLICANT_QUESTIONNAIRES } from '../src/engine/profile/profile-fields'
import { formAnswers } from '../web/src/lib/form-answers'
import { type Draft, MODULES, SETTINGS_GROUPS, SETTINGS_TABS, visibleSettingsGroups } from '../web/src/lib/forms'
import { careerDnaKey, groupQuestionKeys, settingsPageKeys, withQuiz } from '../web/src/lib/settings-questions'
import { DEFAULT_QUIZ, QUIZ, quizChanges, quizOf } from '../web/src/lib/wizard'
import { AGREEMENTS_KEY, COMMON_PROFILE_KEYS } from '../web/src/lib/wizard-common'
import { TARGET_KEYS } from '../web/src/lib/wizard-targets'

/** Every question the welcome wizard asks, read from its own step definitions. */
function wizardQuestionKeys(): string[] {
  const applicationForm = Object.values(APPLICANT_QUESTIONNAIRES)
    .flatMap((questionnaire) => questionnaire?.questions ?? [])
    .flatMap((question) => question.choices)
    .flatMap((choice) => [...choice.answer, ...(choice.alsoWrites ?? [])])
    .map((write) => write.key)
  return [...new Set([
    ...QUIZ.map(careerDnaKey),
    ...TARGET_KEYS,
    ...MODULES.map(([key]) => `modules.${key}`),
    ...COMMON_PROFILE_KEYS,
    AGREEMENTS_KEY,
    ...applicationForm,
  ])]
}

const ALL_MODULES = (on: boolean): Draft => ({ modules: Object.fromEntries(MODULES.map(([key]) => [key, on])) })

/** A profile and settings whose answers open every conditional question the wizard can ask. */
const PROFILE: Draft = { countries: ['US'], relocation: 'yes', sponsorship_required: true, work_modes: ['remote'], pay_floor: 0 }
const settingsWith = (modules: Draft): Draft => ({ ...modules, apply: { eeo: 'from_profile' } })

const missingFromSettings = (settings: Draft, profile: Draft, shown = settingsPageKeys(settings, profile)) =>
  wizardQuestionKeys().filter((key) => !shown.includes(key))

describe('the Settings page holds every welcome wizard question', () => {
  test('the wizard questions are read from every step', () => {
    const keys = wizardQuestionKeys()
    for (const key of ['career_dna.builder', 'career_dna.mode', 'target_titles', 'locations', 'currency', 'modules.apply',
      'start_date', 'government_official', 'pronouns', 'apply.agreements', 'us_work_authorized', 'apply.eeo', 'apply.self_id.race']) {
      expect(keys).toContain(key)
    }
  })

  test.each([['off', false], ['on', true]] as const)('with every module %s, Settings shows each wizard question', (_, on) => {
    expect(missingFromSettings(settingsWith(ALL_MODULES(on)), PROFILE)).toEqual([])
  })

  test('a wizard question missing from Settings is reported by name', () => {
    const settings = settingsWith(ALL_MODULES(false))
    const withoutTargets = SETTINGS_TABS.flatMap(([tab]) => visibleSettingsGroups(tab, settings))
      .filter((group) => group.title !== 'Search Targets')
      .flatMap((group) => groupQuestionKeys(group, settings, PROFILE))
    expect(missingFromSettings(settings, PROFILE, withoutTargets)).toEqual([...TARGET_KEYS])
  })

  test('each wizard question is shown once on the Settings page', () => {
    const shown = settingsPageKeys(settingsWith(ALL_MODULES(true)), PROFILE)
    for (const key of wizardQuestionKeys()) expect(shown.filter((entry) => entry === key)).toHaveLength(1)
  })

  test('search targets show every wizard question whatever the work mode, as the wizard asks them', () => {
    const group = SETTINGS_GROUPS.find((candidate) => candidate.title === 'Search Targets')!
    expect(group.store).toBe('profile')
    expect(groupQuestionKeys(group, {}, { work_modes: ['remote'] })).toEqual([...TARGET_KEYS])
  })
})

describe('Settings saves a wizard answer to the store the wizard writes', () => {
  test('a Career DNA answer writes the profile fields the wizard writes, and reads back', () => {
    const next = { ...DEFAULT_QUIZ, mode: 'hybrid', risk: 10, builder: 80 }
    const profile = withQuiz({ name: '<your name>' }, next)
    expect(profile).toEqual({ name: '<your name>', ...quizChanges(DEFAULT_QUIZ, next) })
    expect(profile.work_modes).toEqual(['hybrid'])
    expect(quizOf(profile)).toMatchObject({ mode: 'hybrid', risk: 10, builder: 80 })
  })

  test('an unchanged Career DNA answer leaves the profile as it is', () => {
    const profile = { career_dna: 'x' }
    expect(withQuiz(profile, quizOf(profile))).toEqual(profile)
  })

  test('the agreements and the US questions are settings answers; the common questions are profile answers', () => {
    const answers = formAnswers(PROFILE, settingsWith(ALL_MODULES(false)))
    const storeOf = (key: string) => answers.find((answer) => answer.field.key === key)?.store
    expect(storeOf(AGREEMENTS_KEY)).toBe('settings')
    expect(storeOf('apply.self_id.gender')).toBe('settings')
    for (const key of COMMON_PROFILE_KEYS) expect(storeOf(key)).toBe('profile')
    expect(storeOf('us_work_authorized')).toBe('profile')
  })
})
