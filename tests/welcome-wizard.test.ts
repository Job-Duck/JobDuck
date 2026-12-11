import { describe, expect, test } from 'bun:test'
import { SENIORITIES } from '../src/engine/posting/fields'
import { SENIORITY } from '../web/src/lib/forms'
import { currencyFor, FALLBACK_CURRENCY, LOCATION_LIMIT, targetCountries, LOCATIONS, searchLocations } from '../web/src/lib/locations'
import { inferTrack, levelsFor, pruneToTrack, SENIORITY_LABELS, toggleLevel, TRACKS } from '../web/src/lib/seniority'
import { APPLICANT_QUESTIONNAIRES, fieldValue, missingFields, PROFILE_FIELDS, questionnaireFor } from '../src/engine/profile/profile-fields'
import { Permissions as PermissionsSchema } from '../src/engine/permissions/permissions'
import { ProfileUpdate } from '../src/engine/profile/profile'
import { setPath } from '../web/src/lib/paths'
import {
  careerDna, companyStages, DEFAULT_QUIZ, isToggle, moduleChanges, modeOf, QUIZ, quizChanges, quizOf, WELCOME_COPY, WIZARD_STEPS,
  workModesOf,
} from '../web/src/lib/wizard'
import { wizardStart } from '../web/src/lib/wizard-start'
import { handleApi } from '../src/dashboard/api'
import { type Json, migratedDb, sandbox } from './helpers'
import {
  answerOf, applicationFormTitle, basicsQuestionnaires, isVoluntary, latestRevisions, permissionsChanged, profileChanges,
  SELF_ID_BANNER, withAnswer, type BasicsStores, type Question,
} from '../web/src/lib/wizard-basics'
import { choicesWith, profileField, schemaOptions, SETTINGS_GROUPS } from '../web/src/lib/forms'
import { chosenCountries, currencyOf, targetChanges, targetsMissing, targetsOf, targetWrites, type Targets } from '../web/src/lib/wizard-targets'
import type { Permissions, PermissionsView, ProfileView } from '../web/src/lib/types'
import { doneSummary, nextStep, NOTHING_SAVED, STILL_NEEDED } from '../web/src/lib/wizard-done'
import {
  AGREEMENT_CHOICES, agreementsChanged, asksSponsorship, COMMON_COPY, commonAnswersOf, commonChanges, commonMissing,
  commonDraft, ELIGIBILITY_KEYS, RESIDENCE_KEYS, withAgreements, type CommonAnswers,
} from '../web/src/lib/wizard-common'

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
      doneSummary({ uploaded: 'resume.pdf', saved: { ...NOTHING_SAVED, quiz: true, targets: true, modules: true }, modulesOn: 1 }).title,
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
  test('Common Questions comes right before Application Form, after Modules, and Done is last', () => {
    expect([...WIZARD_STEPS]).toEqual(['Welcome', 'Career DNA', 'Targets', 'Modules', 'Common Questions', 'Application Form', 'Done'])
    expect(WIZARD_STEPS.filter((step) => !titleCased(step))).toEqual([])
    expect(titleCased(STILL_NEEDED)).toBe(true)
  })
})

describe('target countries', () => {
  test('a country name or a ", <code>" suffix names its country, once each, in order', () => {
    expect(targetCountries(['United States', 'California, US', 'Toronto, CA', 'Canada'])).toEqual(['US', 'CA'])
    expect(targetCountries(['Berlin, DE', 'San Francisco Bay Area, US'])).toEqual(['DE', 'US'])
  })

  test('nothing, or text that names no country, gives no countries', () => {
    expect(targetCountries([])).toEqual([])
    expect(targetCountries(['Somewhere Nice', 'Gotham, XX'])).toEqual([])
  })
})

describe('applicant questionnaire registry', () => {
  test('looks questionnaires up by country: US has one, Canada none', () => {
    expect(questionnaireFor('US')).toBe(APPLICANT_QUESTIONNAIRES.US)
    expect(questionnaireFor('CA')).toBeUndefined()
    expect(Object.keys(APPLICANT_QUESTIONNAIRES)).toEqual(['US'])
  })

  test('the US eligibility questions are Yes or No and cite the DOJ IER FAQ', () => {
    const [work, sponsorship] = questionnaireFor('US')!.questions.slice(0, 2) as [Question, Question]
    for (const question of [work, sponsorship]) {
      expect(question.choices.map((choice) => choice.label)).toEqual(['Yes', 'No'])
      expect(question.source.url).toMatch(/^https:\/\/www\.justice\.gov\//)
    }
  })

  test('every key a questionnaire writes is a profile field or a permissions key with that value allowed', () => {
    const profileKeys: string[] = PROFILE_FIELDS.filter((field) => field.store === 'profile').map((field) => field.key)
    const writes = Object.values(APPLICANT_QUESTIONNAIRES).flatMap((questionnaire) => questionnaire!.questions)
      .flatMap((question) => question.choices).flatMap((choice) => [...choice.answer, ...(choice.alsoWrites ?? [])])
    for (const write of writes) {
      if (write.store === 'profile') expect(profileKeys).toContain(write.key)
      else expect(() => PermissionsSchema.parse(setPath({ modules: {} }, write.key, write.value))).not.toThrow()
    }
  })
})

describe('Application Basics', () => {
  const US = questionnaireFor('US')!
  const question = (id: string) => US.questions.find((item) => item.id === id)!
  const storesWith = (profile: Record<string, unknown> = {}, apply: Record<string, unknown> = {}): BasicsStores => ({
    profile,
    permissions: { modules: {}, apply } as BasicsStores['permissions'],
  })
  const changes = (stores: BasicsStores, initial = storesWith()) => profileChanges(basicsQuestionnaires(['United States']), initial, stores)

  test('a US location shows the US questions, a mixed US and Canada selection too, and Canada alone shows none', () => {
    expect(basicsQuestionnaires(['New York City, US'])).toEqual([{ country: 'US', ...US }])
    expect(basicsQuestionnaires(['Toronto, CA', 'United States', 'Ontario, CA']).map((item) => item.country)).toEqual(['US'])
    expect(basicsQuestionnaires(['Canada', 'Toronto, CA'])).toEqual([])
    expect(basicsQuestionnaires([])).toEqual([])
  })

  test('the work authorization answer saves to us_work_authorized', () => {
    const empty = storesWith()
    expect(answerOf(empty, question('legal_right_to_work'))).toBeUndefined()
    expect(changes(empty)).toEqual({})
    const answered = withAnswer(empty, question('legal_right_to_work'), 'no')
    expect(answerOf(answered, question('legal_right_to_work'))).toBe('no')
    expect(changes(answered)).toEqual({ us_work_authorized: false })
  })

  test('the sponsorship answer writes both sponsorship fields together', () => {
    expect(changes(withAnswer(storesWith(), question('visa_sponsorship'), 'yes')))
      .toEqual({ sponsorship_required: true, sponsorship_required_future: true })
    const stored = storesWith({ sponsorship_required: true })
    expect(changes(withAnswer(stored, question('visa_sponsorship'), 'no'), stored))
      .toEqual({ sponsorship_required: false, sponsorship_required_future: false })
  })

  test('the sponsorship control shows Yes when either is true, No when both are false, else unanswered', () => {
    const shown = (profile: Record<string, unknown>) => answerOf(storesWith(profile), question('visa_sponsorship'))
    expect(shown({ sponsorship_required: true })).toBe('yes')
    expect(shown({ sponsorship_required: false, sponsorship_required_future: true })).toBe('yes')
    expect(shown({ sponsorship_required: false, sponsorship_required_future: false })).toBe('no')
    expect(shown({ sponsorship_required: false })).toBeUndefined()
    expect(shown({})).toBeUndefined()
  })

  test('a veteran or not-veteran answer also turns on answering EEO questions from the profile', () => {
    for (const status of ['veteran', 'not_veteran']) {
      const current = withAnswer(storesWith({}, { eeo: 'decline' }), question('protected_veteran'), status)
      expect(current.permissions).toMatchObject({ apply: { eeo: 'from_profile', self_id: { veteran_status: status } } })
      expect(answerOf(current, question('protected_veteran'))).toBe(status)
    }
  })

  test('declining leaves the EEO policy as it is and changes no profile field', () => {
    const initial = storesWith({}, { eeo: 'decline' })
    const current = withAnswer(initial, question('protected_veteran'), 'decline')
    expect(current.permissions).toMatchObject({ apply: { eeo: 'decline', self_id: { veteran_status: 'decline' } } })
    expect(permissionsChanged(initial, current)).toBe(true)
    expect(changes(current)).toEqual({})
  })

  test('an unknown choice changes nothing', () => {
    const stores = storesWith()
    expect(withAnswer(stores, question('visa_sponsorship'), 'maybe')).toBe(stores)
  })

  test('a key shared by two countries is saved once', () => {
    const twice = [{ country: 'US', ...US }, { country: 'US', ...US }]
    const current = withAnswer(storesWith(), question('legal_right_to_work'), 'yes')
    expect(profileChanges(twice, storesWith(), current)).toEqual({ us_work_authorized: true })
  })

  test('the page is titled from the country name: US Application Form', () => {
    expect(applicationFormTitle(basicsQuestionnaires(['United States']))).toBe('US Application Form')
    expect(titleCased(applicationFormTitle([US]))).toBe(true)
  })

  test('the US form asks the six questions in order, with the Greenhouse option labels verbatim', () => {
    const labels = (id: string) => question(id).choices.map((choice) => choice.label)
    expect(US.questions.map((item) => item.label)).toEqual([
      'Do You Have the Legal Right to Work in the United States?',
      'Will You Need Sponsorship for an Employment Visa?',
      'Gender',
      'Race',
      'Veteran Status',
      'Disability',
    ])
    expect(labels('gender')).toEqual(['Male', 'Female', 'Decline To Self Identify'])
    expect(labels('race')).toEqual([
      'American Indian or Alaskan Native', 'Asian', 'Black or African American', 'Hispanic or Latino',
      'Native Hawaiian or Other Pacific Islander', 'White', 'Two or More Races', 'Decline To Self Identify',
    ])
    expect(labels('protected_veteran')).toEqual([
      'I identify as one or more of the classifications of a protected veteran', 'I am not a protected veteran', "I don't wish to answer",
    ])
    expect(labels('disability')).toEqual([
      'Yes, I have a disability (or previously had a disability)', "No, I don't have a disability", "I don't wish to answer",
    ])
  })

  test('the banner above the voluntary questions reads the approved text exactly', () => {
    expect(SELF_ID_BANNER).toBe('These questions are voluntary. Job Duck never sends or shares your answers: they stay on this computer, '
      + 'and your agent uses them only to fill in the same questions on job applications.')
    expect(US.questions.map(isVoluntary)).toEqual([false, false, true, true, true, true])
  })

  test('each self-identification question cites the Greenhouse source, disability the Samsara form', () => {
    for (const id of ['gender', 'race', 'protected_veteran']) expect(question(id).source.url).toContain('boards-api.greenhouse.io')
    expect(question('disability').source.name).toContain('Samsara')
  })

  const SELF_ID = { gender: 'gender', race: 'race', protected_veteran: 'veteran_status', disability: 'disability_status' } as const

  test('every self-identification question starts on its decline option, so Continue never waits on it', () => {
    for (const stores of [storesWith(), storesWith({}, PermissionsSchema.parse({}).apply)]) {
      for (const id of Object.keys(SELF_ID)) expect(answerOf(stores, question(id))).toBe('decline')
    }
  })

  test('each self-identification answer saves a stable id under apply.self_id and turns on answering from settings', () => {
    for (const [id, key] of Object.entries(SELF_ID)) {
      for (const choice of question(id).choices) {
        const current = withAnswer(storesWith({}, { eeo: 'decline' }), question(id), choice.value)
        expect(fieldValue(current.permissions, `apply.self_id.${key}`)).toBe(choice.value)
        expect(fieldValue(current.permissions, 'apply.eeo')).toBe(choice.value === 'decline' ? 'decline' : 'from_profile')
        expect(answerOf(current, question(id))).toBe(choice.value)
        expect(PermissionsSchema.parse(current.permissions).apply.self_id[key]).toBe(choice.value as never)
        expect(changes(current)).toEqual({})
      }
    }
  })

  test('the settings veteran select uses the same official choices', () => {
    const veteran = SETTINGS_GROUPS.flatMap((group) => group.fields).find((field) => field.key === 'apply.self_id.veteran_status')
    expect(veteran?.options).toEqual(question('protected_veteran').choices.map(({ value, label }) => [value, label]))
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
  test('a blank salary is left unset', () => {
    const targets = targetsOf({ target_titles: ['Lighthouse Keeper'] })
    expect(targets.pay_floor).toBeUndefined()
    expect(targetChanges(targets)).not.toHaveProperty('pay_floor')
  })

  test('a typed salary, 0 included, is saved', () => {
    for (const pay_floor of [0, 85000]) {
      expect(targetChanges({ ...targetsOf({}), pay_floor })).toMatchObject({ pay_floor })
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

const EVERY_STEP_SAVED = { quiz: true, targets: true, modules: true, common: true, basics: true }
const NO_PERMISSIONS: Permissions = { modules: {}, apply: {} }
const US = ['US']
const ELIGIBLE: Partial<CommonAnswers> = {
  citizenship: ['DE'], work_authorization: 'Germany: citizen', us_person: false, relocation: 'no',
}
const commonAnswers = (overrides: Partial<CommonAnswers> = {}): CommonAnswers => ({
  ...commonAnswersOf({}, NO_PERMISSIONS),
  ...overrides,
})

const completeTargets = (overrides: Partial<Targets> = {}): Targets => ({
  ...targetsOf({}),
  target_titles: ['Lighthouse Keeper'],
  locations: ['Berlin, DE'],
  pay_floor: 60000,
  ...overrides,
})

describe('Targets asks everything find and apply need from it', () => {
  test('countries are derived from the targeted locations on save', () => {
    expect(targetChanges(completeTargets({ locations: ['Toronto, CA', 'United States', 'California, US'] })).countries)
      .toEqual(['CA', 'US'])
  })

  test('no recognised location leaves the stored countries alone', () => {
    expect(targetChanges(completeTargets({ locations: [] }))).not.toHaveProperty('countries')
  })

  test('the currency defaults from the first targeted country with a known one, else USD', () => {
    expect(currencyOf(completeTargets({ locations: ['Berlin, DE', 'London, GB'] }))).toBe('EUR')
    expect(currencyOf(completeTargets({ locations: ['Somewhere Nice', 'London, GB'] }))).toBe('GBP')
    expect(currencyOf(completeTargets({ locations: ['Antarctica'] }))).toBe(FALLBACK_CURRENCY)
    expect(currencyOf(completeTargets({ locations: [] }))).toBe('USD')
    expect(currencyFor(['XX'])).toBe('USD')
  })

  test('a typed currency wins over the default and is saved with the salary', () => {
    expect(targetChanges(completeTargets({ currency: 'chf' }))).toMatchObject({ pay_floor: 60000, currency: 'CHF' })
    expect(targetChanges(completeTargets())).toMatchObject({ currency: 'EUR' })
  })

  test('the stored currency is read back', () => {
    expect(targetsOf({ currency: 'GBP' })).toMatchObject({ currency: 'GBP' })
  })

  test('Targets neither reads nor saves relocation or the start date', () => {
    const targets = targetsOf({ relocation: 'yes', relocation_locations: ['Dublin, IE'], start_date: '2_weeks' })
    for (const key of ['relocation', 'relocation_locations', 'start_date']) {
      expect(targets).not.toHaveProperty(key)
      expect(targetChanges(targets)).not.toHaveProperty(key)
    }
  })

  test('a complete step leaves nothing missing', () => {
    expect(targetsMissing({}, completeTargets())).toEqual([])
  })

  test('the salary blocks the step until it is set, and 0 needs no currency', () => {
    expect(targetsMissing({}, completeTargets({ pay_floor: undefined }))).toEqual(['pay_floor'])
    expect(targetsMissing({}, completeTargets({ pay_floor: 0 }))).toEqual([])
  })

  test('a location is required, and relocation never blocks the step', () => {
    expect(targetsMissing({ relocation: 'yes' }, completeTargets())).toEqual([])
    expect(targetsMissing({}, completeTargets({ locations: [] }))).toEqual(['locations'])
    expect(targetsMissing({ countries: ['US'] }, completeTargets({ locations: [] }))).toEqual([])
  })

  test('fields outside the step never block it', () => {
    expect(targetsMissing({ sponsorship_required: undefined }, completeTargets())).toEqual([])
  })

  test('After the wizard with a resume imported, nothing is Still Needed', () => {
    const permissions = PermissionsSchema.parse({ modules: { cv: true, find: true, track: true, apply: true, interview: true } })
    const quiz = { work_modes: workModesOf('hybrid'), career_dna: 'answers' }
    const imported = { name: 'Robin Example', experience: [{ title: 'Engineer' }] }
    const targets = completeTargets({ locations: ['San Francisco Bay Area, US'] })
    const basics = { us_work_authorized: true, sponsorship_required: false, sponsorship_required_future: false }
    const common = commonChanges(commonAnswers({ start_date: '1_month', non_compete: false, government_official: false, ...ELIGIBLE }), imported, asksSponsorship(true), US)
    const profile = { ...imported, ...quiz, ...targetChanges(targets), ...common, ...basics }
    expect(targetsMissing({ ...imported, ...quiz }, targets)).toEqual([])
    const missing = missingFields(profile, permissions).map((field) => field.label)
    expect(doneSummary({ uploaded: 'resume.pdf', saved: EVERY_STEP_SAVED, modulesOn: 5, missing }).missing).toEqual([])
  })

  test('the step labels are Title Case', () => {
    expect(['When Can You Start?', ...schemaOptions('start_date').map(([, label]) => label)]
      .filter((text) => !titleCased(text))).toEqual([])
  })
})

describe('a select keeps a value that matches no option', () => {
  test('an old free-text value is offered as it is until another is picked', () => {
    const options = schemaOptions('start_date')
    expect(choicesWith(options, 'two weeks after an offer')).toEqual([...options, ['two weeks after an offer', 'two weeks after an offer']])
    expect(choicesWith(options, '2_weeks')).toEqual(options)
    expect(choicesWith(options, undefined)).toEqual(options)
    expect(choicesWith(options, '  ')).toEqual(options)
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

describe('Common Questions', () => {
  test('answers are prefilled from the profile and the stored agreements policy, which defaults to accept', () => {
    const fields = {
      start_date: '2_weeks', non_compete: false, location: 'Springfield, US', postal_code: '00000', languages: ['English'],
      preferred_name: 'Robin', pronouns: 'they/them', sponsorship_required: true,
    }
    expect(commonAnswersOf(fields, { modules: {}, apply: { agreements: 'ask' } })).toEqual({
      ...fields, sponsorship_required_future: undefined, agreements: 'ask',
      citizenship: [], work_authorization: '', visa_type: undefined, visa_note: '', us_person: undefined, relocation: undefined,
      relocation_locations: [],
    })
    expect(commonAnswersOf({}, NO_PERMISSIONS)).toMatchObject({
      start_date: undefined, non_compete: undefined, location: '', postal_code: '', languages: [], agreements: 'accept',
    })
  })

  test('Where You Live always asks both parts, prefilled from the profile, and saves only an edit', () => {
    expect(RESIDENCE_KEYS).toEqual(['location', 'postal_code'])
    const stored = { location: 'Springfield, US', postal_code: '00000' }
    const answers = commonAnswersOf(stored, NO_PERMISSIONS)
    expect(answers).toMatchObject(stored)
    expect(commonChanges(answers, stored, false, US)).toEqual({})
    expect(commonChanges({ ...answers, location: ' Shelbyville, US ' }, stored, false, US)).toEqual({ location: 'Shelbyville, US' })
    expect(commonChanges({ ...answers, postal_code: '11111' }, stored, false, US)).toEqual({ postal_code: '11111' })
  })

  test('US Person is shown and required only when the chosen countries include the US', () => {
    const usPerson = profileField('us_person')
    const answered = commonAnswers({ start_date: 'immediately', non_compete: false, government_official: false, ...ELIGIBLE, us_person: undefined })
    expect(usPerson.when?.(commonDraft(answered, ['CA', 'US']))).toBe(true)
    expect(commonMissing(answered, false, ['CA', 'US'])).toEqual(['us_person'])
    expect(usPerson.when?.(commonDraft(answered, ['CA']))).toBe(false)
    expect(usPerson.when?.(commonDraft(answered, []))).toBe(false)
    expect(commonMissing(answered, false, ['CA'])).toEqual([])
    expect(commonMissing(answered, false, [])).toEqual([])
  })

  test('a hidden US Person answer is neither sent nor cleared', () => {
    const stored = { us_person: true }
    const answers = commonAnswers({ ...commonAnswersOf(stored, NO_PERMISSIONS), us_person: false })
    expect(commonChanges(answers, stored, false, ['CA'])).not.toHaveProperty('us_person')
    expect(commonChanges(commonAnswers({ us_person: undefined }), stored, false, ['CA'])).not.toHaveProperty('us_person')
    expect(commonChanges(answers, stored, false, US)).toMatchObject({ us_person: false })
  })

  test('the countries come from the Targets step in progress, else the saved profile', () => {
    const stored = { countries: ['CA'], locations: ['Toronto, CA'] }
    expect(chosenCountries(stored, null)).toEqual(['CA'])
    expect(chosenCountries(stored, completeTargets({ locations: ['Toronto, CA', 'New York City, US'] }))).toEqual(['CA', 'US'])
    expect(chosenCountries(stored, completeTargets({ locations: ['Toronto, CA'] }))).toEqual(['CA'])
    expect(chosenCountries({}, completeTargets({ locations: [] }))).toEqual([])
  })

  test('Continue is blocked until the start date, the non-compete, the government official and the eligibility answers are answered', () => {
    expect(commonMissing(commonAnswers(), false, US)).toEqual([
      'start_date', 'non_compete', 'government_official', 'citizenship', 'work_authorization', 'us_person', 'relocation',
    ])
    expect(commonMissing(commonAnswers({ start_date: 'immediately', ...ELIGIBLE }), false, US)).toEqual(['non_compete', 'government_official'])
    expect(commonMissing(commonAnswers({ start_date: 'immediately', non_compete: false, ...ELIGIBLE }), false, US)).toEqual(['government_official'])
    expect(commonMissing(commonAnswers({ start_date: 'immediately', non_compete: false, government_official: false, ...ELIGIBLE }), false, US))
      .toEqual([])
    expect(commonMissing(commonAnswers({ start_date: 'immediately', non_compete: false, government_official: true, ...ELIGIBLE }), false, US))
      .toEqual([])
    expect(commonMissing(
      commonAnswers({ start_date: 'immediately', non_compete: false, government_official: false, ...ELIGIBLE, work_authorization: '  ' }), false, US,
    )).toEqual(['work_authorization'])
  })

  test('the government official answer is prefilled from the profile and saved with the step', () => {
    expect(commonAnswersOf({ government_official: true }, NO_PERMISSIONS).government_official).toBe(true)
    expect(commonAnswersOf({ government_official: 'no' }, NO_PERMISSIONS).government_official).toBeUndefined()
    const changes = commonChanges(commonAnswers({ government_official: false }), {}, false, US)
    expect(changes).toEqual({ government_official: false })
    expect(() => ProfileUpdate.parse(changes)).not.toThrow()
    expect(commonChanges(commonAnswers({ government_official: true }), { government_official: true }, false, US)).toEqual({})
  })

  test('the step asks Citizenship, Work Authorization, Visa Type, Visa Note, US Person and Open To Relocating, then Where You Would Relocate on yes', () => {
    expect(ELIGIBILITY_KEYS.map((key) => profileField(key).label)).toEqual([
      'Citizenship', 'Work Authorization', 'Visa Type', 'Visa Note', 'US Person', 'Open To Relocating', 'Where You Would Relocate',
    ])
    const where = profileField('relocation_locations')
    expect(where.when?.({ relocation: 'yes' })).toBe(true)
    expect(where.when?.({ relocation: 'no' })).toBe(false)
    expect(profileField('citizenship').type).toBe(profileField('countries').type)
  })

  test('the eligibility answers are saved with the step, and a relocation answer keeps where', () => {
    const answers = commonAnswers({
      start_date: 'immediately', non_compete: false, citizenship: ['US', 'CA'], work_authorization: 'US: citizen; Canada: citizen',
      us_person: true, relocation: 'yes', relocation_locations: ['Toronto, CA'],
    })
    const changes = commonChanges(answers, {}, false, US)
    expect(changes).toMatchObject({
      citizenship: ['US', 'CA'], work_authorization: 'US: citizen; Canada: citizen', us_person: true, relocation: 'yes',
      relocation_locations: ['Toronto, CA'],
    })
    expect(() => ProfileUpdate.parse(changes)).not.toThrow()
    const stored = { citizenship: ['US'], work_authorization: 'US: citizen', us_person: true, relocation: 'no' }
    expect(commonChanges(commonAnswersOf(stored, NO_PERMISSIONS), stored, false, US)).toEqual({})
  })

  test('optional answers never block the step', () => {
    const answered = commonAnswers({
      start_date: 'immediately', non_compete: true, government_official: false, location: '', languages: [], pronouns: '', ...ELIGIBLE, relocation: 'yes',
    })
    expect(commonMissing(answered, false, US)).toEqual([])
  })

  test('sponsorship now and later are asked, and required, only when the Application Form is skipped', () => {
    expect(asksSponsorship(false)).toBe(true)
    expect(asksSponsorship(true)).toBe(false)
    const base = commonAnswers({ start_date: 'immediately', non_compete: false, government_official: false, ...ELIGIBLE })
    expect(commonMissing(base, true, US)).toEqual(['sponsorship_required', 'sponsorship_required_future'])
    expect(commonMissing({ ...base, sponsorship_required: false, sponsorship_required_future: true }, true, US)).toEqual([])
  })

  test('Visa Type is shown always but required only while sponsorship is needed now', () => {
    const visa = profileField('visa_type')
    expect(visa.when).toBeUndefined()
    expect(visa.options?.map(([, label]) => label)).toEqual([
      'None Needed', 'H-1B', 'H-1B Transfer', 'F-1 OPT', 'F-1 STEM OPT', 'O-1', 'TN', 'L-1', 'Green Card Pending', 'Other',
    ])
    const base = commonAnswers({ start_date: 'immediately', non_compete: false, government_official: false, ...ELIGIBLE })
    expect(commonMissing({ ...base, sponsorship_required: true }, false, US)).toEqual(['visa_type'])
    expect(commonMissing({ ...base, sponsorship_required: true, visa_type: 'f1_opt' }, false, US)).toEqual([])
    expect(commonMissing({ ...base, sponsorship_required: false }, false, US)).toEqual([])
    expect(commonMissing({ ...base, sponsorship_required: true, sponsorship_required_future: true }, true, US)).toEqual(['visa_type'])
  })

  test('the visa answers are saved with the step', () => {
    const answers = commonAnswers({ start_date: 'immediately', non_compete: false, ...ELIGIBLE, visa_type: 'h1b', visa_note: ' Cap-exempt only ' })
    const changes = commonChanges(answers, {}, false, US)
    expect(changes).toMatchObject({ visa_type: 'h1b', visa_note: 'Cap-exempt only' })
    expect(() => ProfileUpdate.parse(changes)).not.toThrow()
  })

  test('only changed answers are saved, trimmed, and sponsorship only when the step asked it', () => {
    const stored = { location: 'Springfield, US', languages: ['English'] }
    const answers = commonAnswers({
      ...commonAnswersOf(stored, NO_PERMISSIONS), start_date: '1_month', non_compete: false, postal_code: ' 00000 ',
      sponsorship_required: true, sponsorship_required_future: true,
    })
    expect(commonChanges(answers, stored, false, US)).toEqual({ start_date: '1_month', non_compete: false, postal_code: '00000' })
    expect(commonChanges(answers, stored, true, US)).toMatchObject({ sponsorship_required: true, sponsorship_required_future: true })
  })

  test('confirmed languages that the user edits are saved, including clearing them', () => {
    expect(commonChanges(commonAnswers({ languages: ['English', 'Spanish'] }), { languages: ['English'] }, false, US))
      .toEqual({ languages: ['English', 'Spanish'] })
    expect(commonChanges(commonAnswers({ languages: [] }), { languages: ['English'] }, false, US)).toEqual({ languages: [] })
  })

  test('every saved key is a valid profile field', () => {
    const answers = commonAnswers({
      start_date: '1_month', non_compete: true, location: 'Springfield, US', postal_code: '00000', languages: ['English'],
      preferred_name: 'Robin', pronouns: 'they/them', sponsorship_required: false, sponsorship_required_future: false,
    })
    expect(() => ProfileUpdate.parse(commonChanges(answers, {}, true, US))).not.toThrow()
  })

  test('standard agreements offer accept or ask each time, and only a change is written to the permissions', () => {
    expect(AGREEMENT_CHOICES).toEqual([['accept', 'Your Agent Accepts Them'], ['ask', 'Ask Me Each Time']])
    const permissions = PermissionsSchema.parse({})
    expect(agreementsChanged(commonAnswers({ agreements: 'accept' }), permissions)).toBe(false)
    expect(agreementsChanged(commonAnswers({ agreements: 'ask' }), permissions)).toBe(true)
    const next = withAgreements(permissions, 'ask')
    expect(PermissionsSchema.parse(next).apply.agreements).toBe('ask')
    expect(permissions.apply.agreements).toBe('accept')
  })

  test('the step copy is Title Case', () => {
    const labels = [
      COMMON_COPY.title, COMMON_COPY.startDate, COMMON_COPY.residence, COMMON_COPY.languages, COMMON_COPY.agreements,
      ...AGREEMENT_CHOICES.map(([, label]) => label),
      COMMON_COPY.eligibility,
      ...['non_compete', 'government_official', 'postal_code', 'preferred_name', 'pronouns', 'sponsorship_required', 'sponsorship_required_future', ...ELIGIBILITY_KEYS]
        .map((key) => profileField(key).label),
    ]
    expect(labels.filter((text) => !titleCased(text))).toEqual([])
  })

  test('a non-US user who answers Common Questions has nothing left in Still Needed', () => {
    const permissions = PermissionsSchema.parse({ modules: { cv: true, find: true, track: true, apply: true, interview: true } })
    const quiz = { work_modes: workModesOf('hybrid'), career_dna: 'answers' }
    const imported = { name: 'Robin Example', experience: [{ title: 'Engineer' }] }
    const targets = completeTargets({ locations: ['Berlin, DE'] })
    const hasApplicationForm = basicsQuestionnaires(targets.locations).length > 0
    expect(hasApplicationForm).toBe(false)
    const answers = commonAnswers({
      start_date: '1_month', non_compete: false, government_official: false, sponsorship_required: false, sponsorship_required_future: false,
      ...ELIGIBLE,
    })
    const countries = chosenCountries(imported, targets)
    expect(commonMissing(answers, asksSponsorship(hasApplicationForm), countries)).toEqual([])
    const profile = {
      ...imported, ...quiz, ...targetChanges(targets), ...commonChanges(answers, imported, asksSponsorship(hasApplicationForm), countries),
    }
    const missing = missingFields(profile, permissions).map((field) => field.label)
    expect(doneSummary({ uploaded: 'resume.pdf', saved: EVERY_STEP_SAVED, modulesOn: 5, missing }).missing).toEqual([])
  })

  test('the Done summary names the step when it saved something', () => {
    expect(doneSummary({ uploaded: null, saved: { ...NOTHING_SAVED, common: true }, modulesOn: 1 }).body)
      .toContain('your answers to common questions')
    expect(doneSummary({ uploaded: null, saved: { ...NOTHING_SAVED, quiz: true }, modulesOn: 1 }).body)
      .not.toContain('common questions')
  })
})

describe('Career DNA reads back from the stored profile', () => {
  test('every answer the quiz saved is read back from career_dna, work_modes and company_stages', () => {
    const quiz = { builder: 20, team: 'large', mode: 'hybrid', risk: 80, motivation: 90 }
    const fields = { career_dna: careerDna(quiz), work_modes: workModesOf(quiz.mode), company_stages: companyStages(quiz.risk) }
    expect(quizOf(fields)).toEqual(quiz)
  })

  test('work mode comes from work_modes, through modeOf, over the career_dna text', () => {
    const fields = { career_dna: careerDna({ ...DEFAULT_QUIZ, mode: 'onsite' }), work_modes: ['hybrid', 'remote'] }
    expect(quizOf(fields).mode).toBe('hybrid')
    expect(quizOf({ work_modes: ['remote', 'hybrid', 'onsite'] }).mode).toBe('any')
  })

  test('risk inverts company_stages when career_dna is missing or disagrees', () => {
    expect(companyStages(quizOf({ company_stages: companyStages(0) }).risk)).toEqual(companyStages(0))
    expect(companyStages(quizOf({ company_stages: companyStages(100) }).risk)).toEqual(companyStages(100))
    expect(quizOf({ company_stages: [] }).risk).toBe(DEFAULT_QUIZ.risk)
    const stale = { career_dna: careerDna({ ...DEFAULT_QUIZ, risk: 10 }), company_stages: companyStages(90) }
    expect(companyStages(quizOf(stale).risk)).toEqual(companyStages(90))
  })

  test('answers that cannot be recovered keep the defaults', () => {
    expect(quizOf({})).toEqual(DEFAULT_QUIZ)
    expect(quizOf({ career_dna: 'Loves greenfield work at small startups.', work_modes: ['mars'], company_stages: ['seed'] }))
      .toEqual(DEFAULT_QUIZ)
  })

  test('an untouched quiz saves nothing; a touched answer saves only its own field and the Career DNA text', () => {
    const initial = quizOf({ work_modes: ['remote', 'hybrid'], company_stages: ['seed'], career_dna: 'Written by hand.' })
    expect(quizChanges(initial, { ...initial })).toEqual({})
    expect(quizChanges(initial, { ...initial, team: 'any' })).toEqual({ career_dna: careerDna({ ...initial, team: 'any' }) })
    const moved = { ...initial, mode: 'onsite', risk: 90 }
    expect(quizChanges(initial, moved)).toEqual({ work_modes: ['onsite'], company_stages: companyStages(90), career_dna: careerDna(moved) })
  })
})

describe('re-running the setup wizard', () => {
  test('Targets saves only what changed, and nothing when untouched', () => {
    const stored = targetsOf({ target_titles: ['Engineer'], locations: ['United States'], seniority: ['senior'], pay_floor: 100000 })
    expect(targetWrites(stored, { ...stored })).toEqual({})
    expect(targetWrites(stored, { ...stored, target_titles: ['Staff Engineer'] })).toEqual({ target_titles: ['Staff Engineer'] })
  })

  test('Modules saves only the switches the user flipped', () => {
    const stored = { cv: true, find: true, apply: false }
    expect(moduleChanges(stored, { ...stored })).toEqual({})
    expect(moduleChanges(stored, { ...stored, apply: true })).toEqual({ apply: true })
  })

  test('the Welcome step needs no resume on a filled profile', () => {
    expect(WELCOME_COPY.empty.dropHint).toContain('optional')
    expect(WELCOME_COPY.filled.intro).toContain('Continue keeps it')
    expect(doneSummary({ uploaded: null, saved: NOTHING_SAVED, modulesOn: 1, profileFilled: true }).title).toBe('Nothing Changed.')
  })

  test('on a filled profile every step opens prefilled, and Continue through every step writes nothing', () => {
    const box = sandbox()
    const db = migratedDb(box.home)
    try {
      const call = (method: string, path: string, body?: unknown) => {
        const res = handleApi({ db, home: box.home, workspace: box.workspace }, { method, path, query: new URLSearchParams(), body })
        expect({ path, status: res.status, body: res.status === 200 ? null : res.body }).toEqual({ path, status: 200, body: null })
        return res.body as Json
      }
      const quiz = { builder: 25, team: 'large', mode: 'hybrid', risk: 85, motivation: 70 }
      const fields = {
        name: '<your name>', email: 'you@example.com', summary: 'Engineer at Acme.',
        work_modes: ['hybrid', 'remote'], company_stages: companyStages(quiz.risk), career_dna: careerDna(quiz),
        target_titles: ['Engineer'], locations: ['United States'], seniority: ['senior'], pay_floor: 120000,
        start_date: '2_weeks', non_compete: false, citizenship: ['US'], work_authorization: 'Citizen', us_person: true,
        relocation: 'no', languages: ['English'], us_work_authorized: true,
        sponsorship_required: false, sponsorship_required_future: false,
      }
      call('PUT', '/api/profile', { fields, revision: call('GET', '/api/profile').revision })
      const settings = call('GET', '/api/permissions')
      const permissions = structuredClone(settings.permissions)
      permissions.modules = { ...permissions.modules, cv: true, find: true, apply: false }
      permissions.apply = { ...permissions.apply, agreements: 'ask' }
      call('PUT', '/api/permissions', { permissions, revision: settings.revision })

      const profile = call('GET', '/api/profile') as ProfileView
      const stored = call('GET', '/api/permissions') as PermissionsView
      const start = wizardStart(profile, stored, call('GET', '/api/onboarding'))

      expect(start.profileFilled).toBe(true)
      expect(start.quiz).toEqual(quiz)
      expect(start.targets).toMatchObject({ target_titles: ['Engineer'], locations: ['United States'], seniority: ['senior'], pay_floor: 120000 })
      expect(start.modules).toMatchObject({ cv: true, find: true, apply: false })
      const common = commonAnswersOf(profile.fields, stored.permissions)
      expect(common).toMatchObject({ start_date: '2_weeks', non_compete: false, citizenship: ['US'], us_person: true, agreements: 'ask' })
      const questionnaires = basicsQuestionnaires(targetsOf(profile.fields).locations)
      const basics: BasicsStores = { profile: profile.fields, permissions: stored.permissions }
      const legalRight = questionnaires[0]!.questions.find((item) => item.id === 'legal_right_to_work')!
      expect(answerOf(basics, legalRight)).toBe('yes')

      const writes = {
        quiz: quizChanges(start.quiz, { ...start.quiz }),
        targets: targetWrites(start.targets, { ...start.targets }),
        modules: moduleChanges(start.modules, { ...start.modules }),
        common: commonChanges(common, profile.fields, asksSponsorship(start.hasBasics), chosenCountries(profile.fields, null)),
        agreements: agreementsChanged(common, stored.permissions),
        basicsProfile: profileChanges(questionnaires, basics, structuredClone(basics)),
        basicsPermissions: permissionsChanged(basics, structuredClone(basics)),
      }
      expect(writes).toEqual({
        quiz: {}, targets: {}, modules: {}, common: {}, agreements: false, basicsProfile: {}, basicsPermissions: false,
      })
      expect(call('GET', '/api/profile').revision).toBe(profile.revision)
      expect(call('GET', '/api/permissions').revision).toBe(stored.revision)
    } finally {
      db.close()
      box.cleanup()
    }
  })
})
