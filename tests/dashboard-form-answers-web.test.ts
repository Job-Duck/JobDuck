import { describe, expect, test } from 'bun:test'
import { FIELD_GROUP, PROFILE_FIELDS } from '../src/engine/profile/profile-fields'
import { PROFILE_DOC, SETTINGS_DOC } from '../web/src/lib/docs'
import {
  FORM_ANSWERS_HELP, FORM_ANSWERS_TITLE, PROFILE_ANSWER_FIELDS, answerSlugs, formAnswers, isBlankRequired, saveDirty,
} from '../web/src/lib/form-answers'
import { type Draft, PROFILE_GROUPS } from '../web/src/lib/forms'
import type { PermissionsView, ProfileView } from '../web/src/lib/types'

const MINOR_WORDS = new Set(['a', 'an', 'and', 'or', 'of', 'to', 'in'])
const isTitleCase = (text: string) => text.split(/\s+/).every((word, index) => !/^[a-z]/.test(word) || (index > 0 && MINOR_WORDS.has(word)))

const permissions = (patch: Draft = {}): Draft => ({
  modules: { apply: true, find: true, track: true },
  apply: { interview_accommodations: 'No', knows_employee: 'No', answers: {}, ...patch },
})

const keysOf = (profile: Draft, settings: Draft, store?: 'profile' | 'permissions') =>
  formAnswers(profile, settings).filter((answer) => !store || answer.store === store).map((answer) => answer.field.key)

const answer = (key: string, profile: Draft = {}, settings: Draft = permissions()) => {
  const found = formAnswers(profile, settings).find((entry) => entry.field.key === key)
  if (!found) throw new Error(`no form answer ${key}`)
  return found
}

describe('form answer selection', () => {
  test('the profile answers are the Work Eligibility fields the apply skill uses, read from the schema', () => {
    const expected = PROFILE_FIELDS
      .filter((spec) => spec.store === 'profile' && spec.group === FIELD_GROUP.eligibility && (spec.skills as readonly string[]).includes('apply'))
      .map((spec): string => spec.key)
    expect(PROFILE_ANSWER_FIELDS.map((field) => field.key)).toEqual(expected)
    for (const key of ['government_official', 'non_compete', 'start_date', 'notice_period', 'citizenship', 'work_authorization',
      'sponsorship_required', 'sponsorship_required_future', 'visa_type', 'relocation', 'languages', 'education_level']) {
      expect(expected).toContain(key)
    }
    expect(expected).not.toContain('target_titles')
    expect(expected).not.toContain('phone')
  })

  test('a profile answer uses the same control the Profile page draws for it', () => {
    const eligibility = PROFILE_GROUPS.find((group) => group.title === FIELD_GROUP.eligibility)!
    for (const field of PROFILE_ANSWER_FIELDS) {
      const onProfile = eligibility.fields.find((entry) => entry.key === field.key)!
      expect({ label: field.label, type: field.type, help: field.help }).toEqual({ label: onProfile.label, type: onProfile.type, help: onProfile.help })
    }
    expect(answer('government_official').field.type).toBe('yesno')
  })

  test('US Person shows only for a US search and Where You Would Relocate only when open to relocating, as on the Profile page', () => {
    expect(keysOf({ countries: ['CA'] }, permissions())).not.toContain('us_person')
    expect(keysOf({ countries: ['US'] }, permissions())).toContain('us_person')
    expect(keysOf({ relocation: 'no' }, permissions())).not.toContain('relocation_locations')
    expect(keysOf({ relocation: 'yes' }, permissions())).toContain('relocation_locations')
  })

  test('the saved answers are the standard answers, the known [apply.answers] keys and every other key the file holds', () => {
    const keys = keysOf({}, permissions({ answers: { years_kubernetes: '4' } }), 'permissions')
    expect(keys).toEqual([
      'apply.interview_accommodations',
      'apply.knows_employee',
      'apply.answers.heard_about_us',
      'apply.answers.sponsorship_detail',
      'apply.answers.years_kubernetes',
    ])
  })

  test('answerSlugs lists a key once even when the file holds a known one', () => {
    expect(answerSlugs(permissions({ answers: { heard_about_us: 'Website', sponsorship_detail: '' } }))).toEqual(['heard_about_us', 'sponsorship_detail'])
    expect(answerSlugs({})).toEqual(['heard_about_us', 'sponsorship_detail'])
  })

  test('every answer has a Title Case label, and the section says what it is', () => {
    const answers = formAnswers({ countries: ['US'], relocation: 'yes' }, permissions({ answers: { years_kubernetes: '4' } }))
    for (const entry of answers) expect(isTitleCase(entry.field.label)).toBe(true)
    expect(answer('apply.answers.years_kubernetes', {}, permissions({ answers: { years_kubernetes: '4' } })).field.label).toBe('Years Kubernetes')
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
  const settingsView: PermissionsView = { permissions: permissions() as PermissionsView['permissions'], revision: 'settings-rev', path: '<home>/permissions.toml' }

  test('a profile answer saves only that field to /api/profile at the loaded revision', () => {
    const original = PROFILE_DOC.fromView(profileView)
    const government = answer('government_official', original)
    const next = government.write(original, true)
    expect(PROFILE_DOC.url).toBe('/api/profile')
    expect(PROFILE_DOC.body(next, original, profileView)).toEqual({ fields: { government_official: true }, revision: 'profile-rev' })
  })

  test('a saved answer writes into [apply.answers] and saves the permissions at the loaded revision', () => {
    const original = SETTINGS_DOC.fromView(settingsView)
    const heard = answer('apply.answers.heard_about_us', {}, original)
    const next = heard.write(original, 'Company website')
    const body = SETTINGS_DOC.body(next, original, settingsView) as { permissions: Draft; revision: string }
    expect(SETTINGS_DOC.url).toBe('/api/permissions')
    expect(body.revision).toBe('settings-rev')
    expect((body.permissions.apply as Draft).answers).toEqual({ heard_about_us: 'Company website' })
    expect(heard.read(next)).toBe('Company website')
  })

  test('an unknown key with a dot-free slug and a standard answer write where the apply agent reads them', () => {
    const original = permissions({ answers: { years_kubernetes: '4' } })
    const years = answer('apply.answers.years_kubernetes', {}, original)
    expect((years.write(original, '5').apply as Draft).answers).toEqual({ years_kubernetes: '5' })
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
