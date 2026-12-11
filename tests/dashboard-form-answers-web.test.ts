import { describe, expect, test } from 'bun:test'
import { FIELD_GROUP, PROFILE_FIELDS } from '../src/engine/profile/profile-fields'
import { PROFILE_DOC, SETTINGS_DOC } from '../web/src/lib/docs'
import {
  FORM_ANSWERS_HELP, FORM_ANSWERS_TITLE, PROFILE_ANSWER_FIELDS, answerSlugs, formAnswers, isBlankRequired, otherAnswers, saveDirty,
} from '../web/src/lib/form-answers'
import { COMMON_PROFILE_KEYS } from '../web/src/lib/wizard-common'
import { type Draft, PROFILE_GROUPS } from '../web/src/lib/forms'
import type { SettingsFileView, ProfileView } from '../web/src/lib/types'

const MINOR_WORDS = new Set(['a', 'an', 'and', 'or', 'of', 'to', 'in'])
const isTitleCase = (text: string) => text.split(/\s+/).every((word, index) => !/^[a-z]/.test(word) || (index > 0 && MINOR_WORDS.has(word)))

const settingsDraft = (patch: Draft = {}): Draft => ({
  modules: { apply: true, find: true, track: true },
  apply: { interview_accommodations: 'No', knows_employee: 'No', answers: {}, ...patch },
})

const keysOf = (profile: Draft, settings: Draft, store?: 'profile' | 'settings') =>
  formAnswers(profile, settings).filter((answer) => !store || answer.store === store).map((answer) => answer.field.key)

const answer = (key: string, profile: Draft = {}, settings: Draft = settingsDraft()) => {
  const found = formAnswers(profile, settings).find((entry) => entry.field.key === key)
  if (!found) throw new Error(`no form answer ${key}`)
  return found
}

describe('form answer selection', () => {
  test('the profile answers are the Work Eligibility fields the apply skill uses and the Common Questions, read from the schema', () => {
    const common: readonly string[] = COMMON_PROFILE_KEYS
    const expected = PROFILE_FIELDS
      .filter((spec) => spec.store === 'profile' && ((spec.group === FIELD_GROUP.eligibility && (spec.skills as readonly string[]).includes('apply'))
        || common.includes(spec.key)))
      .map((spec): string => spec.key)
    expect(PROFILE_ANSWER_FIELDS.map((field) => field.key)).toEqual(expected)
    for (const key of ['government_official', 'non_compete', 'start_date', 'notice_period', 'citizenship', 'work_authorization',
      'sponsorship_required', 'sponsorship_required_future', 'visa_type', 'relocation', 'languages', 'education_level']) {
      expect(expected).toContain(key)
    }
    for (const key of ['location', 'postal_code', 'preferred_name', 'pronouns']) expect(expected).toContain(key)
    expect(expected).not.toContain('target_titles')
    expect(expected).not.toContain('phone')
  })

  test('a profile answer uses the same control the Profile page draws for it', () => {
    const onProfilePage = PROFILE_GROUPS.flatMap((group) => group.fields)
    for (const field of PROFILE_ANSWER_FIELDS) {
      const onProfile = onProfilePage.find((entry) => entry.key === field.key)!
      expect({ label: field.label, type: field.type, help: field.help }).toEqual({ label: onProfile.label, type: onProfile.type, help: onProfile.help })
    }
    expect(answer('government_official').field.type).toBe('yesno')
  })

  test('US Person shows only for a US search and Where You Would Relocate only when open to relocating, as on the Profile page', () => {
    expect(keysOf({ countries: ['CA'] }, settingsDraft())).not.toContain('us_person')
    expect(keysOf({ countries: ['US'] }, settingsDraft())).toContain('us_person')
    expect(keysOf({ relocation: 'no' }, settingsDraft())).not.toContain('relocation_locations')
    expect(keysOf({ relocation: 'yes' }, settingsDraft())).toContain('relocation_locations')
  })

  test('the settings answers are the agreements, the US questions, the standard answers, the known [apply.answers] keys and the other saved answers', () => {
    expect(keysOf({}, settingsDraft({ answers: { years_kubernetes: '4' } }), 'settings')).toEqual([
      'apply.agreements',
      'apply.eeo',
      'apply.interview_accommodations',
      'apply.knows_employee',
      'apply.answers.heard_about_us',
      'apply.answers.sponsorship_detail',
      'apply.answers',
    ])
    expect(keysOf({}, settingsDraft({ eeo: 'from_profile' }), 'settings')).toEqual(expect.arrayContaining([
      'apply.self_id.gender', 'apply.self_id.race', 'apply.self_id.veteran_status', 'apply.self_id.disability_status',
    ]))
  })

  test('answerSlugs lists each known key once, and the other saved answers hold every other key the file holds', () => {
    expect(answerSlugs()).toEqual(['heard_about_us', 'sponsorship_detail'])
    const settings = settingsDraft({ answers: { heard_about_us: 'Website', years_kubernetes: '4' } })
    expect(otherAnswers(settings)).toEqual({ years_kubernetes: '4' })
    expect(answer('apply.answers', {}, settings).read(settings)).toEqual({ years_kubernetes: '4' })
  })

  test('each answer appears once, so no question is asked twice in the card', () => {
    const keys = keysOf({ countries: ['US'], relocation: 'yes', sponsorship_required: true }, settingsDraft({ eeo: 'from_profile' }))
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('every answer has a Title Case label, and the section says what it is', () => {
    const answers = formAnswers({ countries: ['US'], relocation: 'yes' }, settingsDraft({ answers: { years_kubernetes: '4' } }))
    for (const entry of answers) expect(isTitleCase(entry.field.label)).toBe(true)
    expect(answer('apply.answers').field.label).toBe('Other Saved Answers')
    expect(answer('apply.answers.heard_about_us').field.help).toBeTruthy()
    expect(answer('apply.interview_accommodations').field.help).toBeTruthy()
    expect(isTitleCase(FORM_ANSWERS_TITLE)).toBe(true)
    expect(FORM_ANSWERS_HELP).toContain('application forms')
    expect(FORM_ANSWERS_HELP).toContain('Work Eligibility')
  })

  test('a required answer left blank is marked, an answered or optional one is not', () => {
    expect(isBlankRequired(answer('government_official'), {})).toBe(true)
    expect(isBlankRequired(answer('government_official'), { government_official: false })).toBe(false)
    expect(isBlankRequired(answer('notice_period'), {})).toBe(false)
    const applyOff = { modules: { apply: false } }
    expect(isBlankRequired(answer('government_official', {}, applyOff), {})).toBe(false)
  })
})

describe('form answer save payloads', () => {
  const profileView: ProfileView = {
    fields: { name: '<your name>', government_official: false, countries: ['US'] } as ProfileView['fields'],
    missing_fields: [],
    revision: 'profile-rev',
  }
  const settingsView: SettingsFileView = { settings: settingsDraft() as SettingsFileView['settings'], revision: 'settings-rev', path: '<home>/settings.toml' }

  test('a profile answer saves only that field to /api/profile at the loaded revision', () => {
    const original = PROFILE_DOC.fromView(profileView)
    const government = answer('government_official', original)
    const next = government.write(original, true)
    expect(PROFILE_DOC.url).toBe('/api/profile')
    expect(PROFILE_DOC.body(next, original, profileView)).toEqual({ fields: { government_official: true }, revision: 'profile-rev' })
  })

  test('a saved answer writes into [apply.answers] and saves the settings at the loaded revision', () => {
    const original = SETTINGS_DOC.fromView(settingsView)
    const heard = answer('apply.answers.heard_about_us', {}, original)
    const next = heard.write(original, 'Company website')
    const body = SETTINGS_DOC.body(next, original, settingsView) as { settings: Draft; revision: string }
    expect(SETTINGS_DOC.url).toBe('/api/settings')
    expect(body.revision).toBe('settings-rev')
    expect((body.settings.apply as Draft).answers).toEqual({ heard_about_us: 'Company website' })
    expect(heard.read(next)).toBe('Company website')
  })

  test('the other saved answers and a standard answer write where the apply agent reads them, keeping the known answers', () => {
    const original = settingsDraft({ answers: { heard_about_us: 'Website', years_kubernetes: '4' } })
    const others = answer('apply.answers', {}, original)
    expect((others.write(original, { years_kubernetes: '5', why_us: 'The mission' }).apply as Draft).answers)
      .toEqual({ heard_about_us: 'Website', years_kubernetes: '5', why_us: 'The mission' })
    expect((others.write(original, {}).apply as Draft).answers).toEqual({ heard_about_us: 'Website' })
    const accommodations = answer('apply.interview_accommodations', {}, original)
    expect((accommodations.write(original, 'Yes').apply as Draft).interview_accommodations).toBe('Yes')
  })

  test('saveDirty saves each dirty form, and the first when none is dirty', async () => {
    const saved: string[] = []
    const form = (name: string, dirty: boolean) => ({ dirty, save: async () => { saved.push(name) } })
    await saveDirty([form('settings', true), form('profile', true)])
    expect(saved).toEqual(['settings', 'profile'])
    saved.length = 0
    await saveDirty([form('settings', false), form('profile', true)])
    expect(saved).toEqual(['profile'])
    saved.length = 0
    await saveDirty([form('settings', false), form('profile', false)])
    expect(saved).toEqual(['settings'])
  })
})
