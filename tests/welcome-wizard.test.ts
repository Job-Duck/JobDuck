import { describe, expect, test } from 'bun:test'
import { SENIORITIES } from '../src/engine/posting/fields'
import { SENIORITY } from '../web/src/lib/forms'
import { LOCATION_LIMIT, LOCATIONS, searchLocations } from '../web/src/lib/locations'
import { inferTrack, levelsFor, pruneToTrack, SENIORITY_LABELS, toggleLevel, TRACKS } from '../web/src/lib/seniority'
import { EEO_DEFAULT, missingFields, PROFILE_FIELDS, type FieldSpec } from '../src/engine/profile/profile-fields'
import { careerDna, DEFAULT_QUIZ, isToggle, modeOf, QUIZ, WIZARD_STEPS, workModesOf } from '../web/src/lib/wizard'
import {
  basicsFields, basicsValue, latestRevisions, permissionsChanged, profileChanges, storedValue, withBasic, type BasicsStores,
} from '../web/src/lib/wizard-basics'
import { profileField } from '../web/src/lib/forms'
import { targetChanges, targetsOf } from '../web/src/lib/wizard-targets'
import type { Permissions, PermissionsView, ProfileView } from '../web/src/lib/types'
import { doneSummary, nextStep, NOTHING_SAVED, STILL_NEEDED } from '../web/src/lib/wizard-done'

const titleCased = (text: string) =>
  text.split(/[\s-]+/).filter((word) => word !== 'or' && /^\p{L}/u.test(word)).every((word) => /^\p{Lu}/u.test(word))

describe('quiz', () => {
  test('asks builder, risk, team, mode, then motivation', () => {
    expect(QUIZ.map((question) => question.title)).toEqual([
      'Build New or Improve?',
      'Startup or Established Company?',
      'Team Size',
      'Work Mode',
      'What Drives You?',
    ])
  })

  test('every title, subtitle and label is Title Case', () => {
    const texts = QUIZ.flatMap((question) => [
      question.title,
      question.subtitle,
      ...(isToggle(question) ? question.options.map(([, label]) => label) : [question.left, question.right]),
    ])
    const wrong = texts.filter((text) => !titleCased(text))
    expect(wrong).toEqual([])
  })

  test('wizard labels outside the quiz are Title Case too', () => {
    const texts = [
      ...TRACKS.map(([, label]) => label),
      ...Object.values(SENIORITY_LABELS),
      doneSummary({ uploaded: null, saved: NOTHING_SAVED, modulesOn: 0 }).title,
      doneSummary({ uploaded: 'resume.pdf', saved: { quiz: true, targets: true, modules: true, basics: false }, modulesOn: 1 }).title,
      nextStep('resume.pdf').title,
      nextStep(null).title,
    ]
    expect(texts.filter((text) => !titleCased(text))).toEqual([])
  })

  test('the Title Case check rejects a lowercase word', () => {
    expect(titleCased('Startup and Established Company?')).toBe(false)
    expect(titleCased('Startup or Established Company?')).toBe(true)
    expect(titleCased('On-site')).toBe(false)
    expect(titleCased('On-Site')).toBe(true)
  })
})

describe('work mode', () => {
  test('offers Remote, Hybrid, On-Site and Any', () => {
    const mode = QUIZ.find((question) => question.key === 'mode')
    expect(mode && isToggle(mode) ? mode.options.map(([, label]) => label) : []).toEqual(['Remote', 'Hybrid', 'On-Site', 'Any'])
  })

  test('Any saves every work mode and reads back as Any', () => {
    expect(workModesOf('any')).toEqual(['remote', 'hybrid', 'onsite'])
    expect(modeOf(workModesOf('any'))).toBe('any')
    expect(modeOf(['onsite', 'remote', 'hybrid'])).toBe('any')
  })

  test('a single mode saves and reads back as itself', () => {
    expect(workModesOf('hybrid')).toEqual(['hybrid'])
    expect(modeOf(['hybrid'])).toBe('hybrid')
    expect(modeOf(['remote', 'hybrid'])).toBe('remote')
  })

  test('nothing usable saved leaves the mode unset', () => {
    expect(modeOf([])).toBeUndefined()
    expect(modeOf(['mars'])).toBeUndefined()
  })

  test('Career DNA names Any', () => {
    expect(careerDna({ ...DEFAULT_QUIZ, mode: 'any' })).toContain('- Work Mode: Any')
  })

  test('Team Size offers Any last and Career DNA names it', () => {
    const team = QUIZ.find((question) => question.key === 'team')
    expect(team && isToggle(team) && team.options.map(([, label]) => label)).toEqual(['Small Teams', 'Large Orgs', 'Any'])
    expect(careerDna({ ...DEFAULT_QUIZ, team: 'any' })).toContain('- Team Size: Any')
    expect(DEFAULT_QUIZ.team).toBe('small')
  })
})

describe('seniority', () => {
  test('the web list matches the backend enum exactly', () => {
    expect([...SENIORITY]).toEqual([...SENIORITIES])
    expect(Object.keys(SENIORITY_LABELS)).toEqual([...SENIORITIES])
    expect(SENIORITY_LABELS.entry).toBe('Entry Level')
  })

  test('each track lists its levels in enum order', () => {
    expect(levelsFor('ic')).toEqual(['intern', 'entry', 'mid', 'senior', 'staff', 'principal', 'lead'])
    expect(levelsFor('manager')).toEqual(['lead', 'manager', 'director', 'executive'])
    expect(levelsFor('both')).toEqual([...SENIORITIES])
  })

  test('the track is inferred from saved levels, with lead counting for neither', () => {
    expect(inferTrack([])).toBe('ic')
    expect(inferTrack(['senior', 'staff'])).toBe('ic')
    expect(inferTrack(['director'])).toBe('manager')
    expect(inferTrack(['senior', 'manager'])).toBe('both')
    expect(inferTrack(['lead'])).toBe('ic')
    expect(inferTrack(['lead', 'director'])).toBe('manager')
    expect(inferTrack(['lead', 'staff'])).toBe('ic')
  })

  test('switching track drops levels outside it', () => {
    expect(pruneToTrack(['senior', 'lead', 'director'], 'ic')).toEqual(['senior', 'lead'])
    expect(pruneToTrack(['senior', 'lead', 'director'], 'manager')).toEqual(['lead', 'director'])
    expect(pruneToTrack(['senior', 'director'], 'both')).toEqual(['senior', 'director'])
  })

  test('toggling keeps selections in enum order without duplicates', () => {
    expect(toggleLevel(['staff'], 'entry', true)).toEqual(['entry', 'staff'])
    expect(toggleLevel(['entry', 'staff'], 'staff', true)).toEqual(['entry', 'staff'])
    expect(toggleLevel(['entry', 'staff'], 'entry', false)).toEqual(['staff'])
  })
})

describe('locations', () => {
  test('the list holds countries, states, provinces and metros, once each, and no Remote', () => {
    expect(LOCATIONS).not.toContain('Remote')
    for (const place of ['United States', 'Germany', 'California, US', 'Ontario, CA', 'San Francisco Bay Area, US', 'London, GB', 'Bengaluru, IN']) {
      expect(LOCATIONS).toContain(place)
    }
    expect(new Set(LOCATIONS).size).toBe(LOCATIONS.length)
    expect(LOCATIONS.length).toBeGreaterThan(249 + 50 + 13 + 100)
  })

  test('search is case-insensitive substring matching', () => {
    expect(searchLocations('LONDON')).toContain('London, GB')
    expect(searchLocations('fornia')).toContain('California, US')
    expect(searchLocations('sao paulo')).toContain('São Paulo, BR')
    expect(searchLocations('zzqx')).toEqual([])
  })

  test('matches that start with the query come first', () => {
    expect(searchLocations('san')[0]).toBe('San Francisco Bay Area, US')
  })

  test('results are capped', () => {
    expect(searchLocations('a').length).toBe(LOCATION_LIMIT)
    expect(searchLocations('').length).toBe(LOCATION_LIMIT)
    expect(LOCATION_LIMIT).toBe(50)
  })
})

describe('wizard steps', () => {
  test('modules are chosen before Application Basics, which comes after Targets and before Done', () => {
    expect([...WIZARD_STEPS]).toEqual(['Welcome', 'Career DNA', 'Targets', 'Modules', 'Application Basics', 'Done'])
    expect(WIZARD_STEPS.filter((step) => !titleCased(step))).toEqual([])
    expect(titleCased(STILL_NEEDED)).toBe(true)
  })
})

describe('Application Basics', () => {
  const SPECS: readonly FieldSpec[] = PROFILE_FIELDS
  const spec = (key: string) => SPECS.find((field) => field.key === key)!
  const storesWith = (on: string[], profile: Record<string, unknown> = {}, apply: Record<string, unknown> = {}): BasicsStores => ({
    profile,
    permissions: { modules: Object.fromEntries(on.map((name) => [name, true])), apply } as BasicsStores['permissions'],
  })
  const keys = (fields: readonly { key: string }[]) => fields.map((field) => field.key)
  const missingKeys = (stores: BasicsStores) => keys(missingFields(stores.profile, stores.permissions))

  const ASKED_AT_SETUP = ['notice_period', 'apply.eeo']
  const withoutAskedAtSetup = (listed: string[]) => listed.filter((key) => !ASKED_AT_SETUP.includes(key))

  test('lists exactly the missing required fields for the modules turned on, plus the fields asked once at setup', () => {
    for (const on of [[], ['cv'], ['find'], ['apply'], ['find', 'apply']]) {
      const stores = storesWith(on)
      expect(withoutAskedAtSetup(keys(basicsFields(stores, stores)))).toEqual(missingKeys(stores))
    }
    const apply = storesWith(['find', 'apply'])
    expect(keys(basicsFields(apply, apply))).toEqual(expect.arrayContaining([
      'work_authorization', 'sponsorship_required', 'sponsorship_required_future', 'us_person', 'relocation', 'start_date',
      'years_experience', 'work_modes', 'countries', 'pay_floor', 'apply.answers.heard_about_us',
    ]))
  })

  test('skips what is already answered', () => {
    const stores = storesWith(['find'], { work_authorization: 'Citizen', countries: ['US'] })
    const listed = keys(basicsFields(stores, stores))
    expect(listed).not.toContain('work_authorization')
    expect(listed).not.toContain('countries')
    expect(listed).toEqual(missingKeys(stores))
  })

  test('with apply on, asks the EEO policy and notice period though neither is missing, defaults preselected', () => {
    const stores = storesWith(['apply'], {}, { eeo: EEO_DEFAULT })
    const missing = missingKeys(stores)
    expect(missing).not.toContain('apply.eeo')
    expect(missing).not.toContain('notice_period')
    expect(keys(basicsFields(stores, stores))).toEqual(expect.arrayContaining(ASKED_AT_SETUP))
    expect(basicsValue(stores, spec('apply.eeo'))).toBe(EEO_DEFAULT)
    expect(basicsValue(storesWith(['apply']), spec('apply.eeo'))).toBe(EEO_DEFAULT)
    expect(basicsValue(stores, spec('notice_period'))).toBe('')
  })

  test('the fields asked at setup stay out while apply is off, and stay listed once answered', () => {
    const finding = storesWith(['find'])
    expect(keys(basicsFields(finding, finding))).not.toContain('apply.eeo')
    expect(keys(basicsFields(finding, finding))).not.toContain('notice_period')
    const answered = storesWith(['apply'], { notice_period: 'two weeks' }, { eeo: 'from_profile' })
    expect(keys(basicsFields(answered, answered))).toEqual(expect.arrayContaining(ASKED_AT_SETUP))
  })

  test('the EEO choice saves to permissions and the notice period to the profile', () => {
    const initial = storesWith(['apply'], {}, { eeo: EEO_DEFAULT })
    let current = withBasic(initial, spec('apply.eeo'), 'from_profile')
    current = withBasic(current, spec('notice_period'), 'two weeks')
    expect(current.permissions).toMatchObject({ apply: { eeo: 'from_profile' } })
    expect(permissionsChanged(initial, current)).toBe(true)
    expect(profileChanges(basicsFields(initial, current), current)).toEqual({ notice_period: 'two weeks' })
  })

  test('a conditional field appears once its condition holds and stays while it is answered', () => {
    const initial = storesWith(['find', 'apply'])
    expect(keys(basicsFields(initial, initial))).not.toContain('relocation_locations')
    const relocating = withBasic(initial, spec('relocation'), 'yes')
    expect(keys(basicsFields(initial, relocating))).toContain('relocation_locations')
    const answered = withBasic(relocating, spec('relocation_locations'), ['Berlin'])
    expect(keys(basicsFields(initial, answered))).toContain('relocation_locations')
    expect(keys(basicsFields(initial, withBasic(initial, spec('sponsorship_required'), true)))).toContain('visa_transfer')
  })

  test('answered fields stay listed so the user can still change them', () => {
    const initial = storesWith(['find'])
    const current = withBasic(initial, spec('work_authorization'), 'Citizen')
    expect(keys(basicsFields(initial, current))).toContain('work_authorization')
  })

  test('saves answered profile fields only, and an unanswered boolean is never sent as false', () => {
    const initial = storesWith(['find', 'apply'])
    let current = withBasic(initial, spec('sponsorship_required'), false)
    current = withBasic(current, spec('years_experience'), 4)
    current = withBasic(current, spec('apply.answers.heard_about_us'), 'Company website')
    const changes = profileChanges(basicsFields(initial, current), current)
    expect(changes).toEqual({ sponsorship_required: false, years_experience: 4 })
    expect('sponsorship_required_future' in changes).toBe(false)
  })

  test('permissions-stored answers land in the permissions store', () => {
    const initial = storesWith(['apply'], {}, { answers: { referral: 'No' } })
    expect(permissionsChanged(initial, initial)).toBe(false)
    const current = withBasic(initial, spec('apply.answers.heard_about_us'), 'Company website')
    expect(storedValue(current, spec('apply.answers.heard_about_us'))).toBe('Company website')
    expect(current.permissions).toMatchObject({ apply: { answers: { referral: 'No', heard_about_us: 'Company website' } } })
    expect(permissionsChanged(initial, current)).toBe(true)
  })
})

describe('Done after Application Basics', () => {
  test('lists what is still missing when the step is skipped', () => {
    const summary = doneSummary({ uploaded: null, saved: NOTHING_SAVED, modulesOn: 2, missing: ['Work Authorization', 'Countries'] })
    expect(summary.missing).toEqual(['Work Authorization', 'Countries'])
  })

  test('names saved application basics and lists nothing when nothing is missing', () => {
    const summary = doneSummary({ uploaded: null, saved: { ...NOTHING_SAVED, basics: true }, modulesOn: 1, missing: [] })
    expect(summary.body).toContain('your application basics')
    expect(summary.missing).toEqual([])
  })
})

describe('Targets salary', () => {
  const FIND_ON = { modules: { find: true } } as unknown as Permissions
  const askedAfterTargets = (stored: Record<string, unknown>) => {
    const profile = { ...stored, ...targetChanges(targetsOf(stored)) }
    const stores = { profile, permissions: FIND_ON }
    return basicsFields(stores, stores).map((field) => field.key)
  }

  test('a blank salary is left unset, so Application Basics still asks it', () => {
    const targets = targetsOf({ target_titles: ['Lighthouse Keeper'] })
    expect(targets.pay_floor).toBeUndefined()
    expect(targetChanges(targets)).not.toHaveProperty('pay_floor')
    expect(askedAfterTargets({ target_titles: ['Lighthouse Keeper'] })).toContain('pay_floor')
  })

  test('a typed salary, 0 included, is saved and not asked again', () => {
    for (const pay_floor of [0, 85000]) {
      expect(targetChanges({ ...targetsOf({}), pay_floor })).toMatchObject({ pay_floor })
      expect(askedAfterTargets({ pay_floor })).not.toContain('pay_floor')
    }
  })

  test('a non-number stored salary reads as unanswered', () => {
    expect(targetsOf({ pay_floor: 'lots' }).pay_floor).toBeUndefined()
  })

  test('the label and help come from the pay_floor schema field', () => {
    const spec = PROFILE_FIELDS.find((field) => field.key === 'pay_floor')!
    expect(profileField('pay_floor')).toMatchObject({ label: spec.label, help: spec.help, min: spec.min })
  })

  test('an unknown profile field names itself', () => {
    expect(() => profileField('no_such_field')).toThrow('no_such_field')
  })
})

describe('Application Basics save conflict', () => {
  test('a retry uses the revisions read after the conflict', () => {
    const permissions = { modules: { apply: true } } as unknown as Permissions
    const profile: ProfileView = { fields: {}, missing_fields: [], revision: 'profile-rev-2' }
    const settings: PermissionsView = { permissions, revision: 'permissions-rev-2', path: 'permissions.json' }
    expect(latestRevisions(profile, settings)).toEqual({
      savedPermissions: permissions,
      permissionsRevision: 'permissions-rev-2',
      profileRevision: 'profile-rev-2',
    })
  })
})
