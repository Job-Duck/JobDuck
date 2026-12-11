import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { ApplyManifest, Permissions, writePermissions } from '../src/engine/permissions/permissions'
import { Profile, ProfileUpdate } from '../src/engine/profile/profile'
import { FIELD_GROUP, PROFILE_FIELDS, SKILL_MODULES, START_DATES, VISA_TYPES, missingFields, type FieldSpec } from '../src/engine/profile/profile-fields'
import { handleApi } from '../src/dashboard/api'
import type { Db } from '../src/engine/db/client'
import { createServer } from '../src/mcp/server'
import { onboardingStatus } from '../src/engine/onboarding/status'
import { readProfile, writeProfileFields } from '../src/engine/db/profile-store'
import { ensureHome, permissionsPath } from '../src/engine/common/paths'

const FIELDS: readonly FieldSpec[] = PROFILE_FIELDS
const NO_DEFAULT_KEYS = [
  'us_work_authorized', 'sponsorship_required', 'sponsorship_required_future', 'us_person', 'relocation', 'start_date', 'years_experience',
  'pay_floor', 'non_compete', 'government_official',
]
const titleCased = (text: string) =>
  text.split(/[\s-]+/).filter((word) => word !== 'or' && /^\p{L}/u.test(word)).every((word) => /^\p{Lu}/u.test(word))

const flatKeys = (value: Record<string, unknown>, prefix = ''): string[] => Object.entries(value).flatMap(([key, item]) =>
  item !== null && typeof item === 'object' && !Array.isArray(item)
    ? flatKeys(item as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])

const fullProfile = () => Profile.parse(Object.fromEntries(FIELDS.filter((field) => field.store === 'profile' && !field.key.includes('.'))
  .map((field) => [field.key, sample(field)])))

function sample(field: FieldSpec): unknown {
  if (field.type === 'boolean') return false
  if (field.type === 'number') return 1
  if (field.type === 'select') return field.options![0]!.value
  if (field.type === 'multi-select') return [field.options![0]!.value]
  if (field.type === 'strings') return ['answered']
  if (field.type === 'records') return []
  return 'answered'
}

const modulesOn = (...on: string[]) => Permissions.parse({ modules: Object.fromEntries(on.map((name) => [name, true])) })
const keysOf = (fields: { key: string }[]) => fields.map((field) => field.key)

describe('the field schema', () => {
  test('defines every profile key once, and the Profile schema is built from it', () => {
    const keys = FIELDS.map((field) => field.key)
    expect(new Set(keys).size).toBe(keys.length)
    const profileKeys = FIELDS.filter((field) => field.store === 'profile').map((field) => field.key)
    expect(flatKeys(fullProfile()).sort()).toEqual([...profileKeys].sort())
    expect(Object.keys(ProfileUpdate.shape).sort()).toEqual([...new Set(profileKeys.map((key) => key.split('.')[0]!))].sort())
  })

  test('holds apply.eeo and apply.answers.heard_about_us as permissions fields matching the permissions schema', () => {
    const eeo = FIELDS.find((field) => field.key === 'apply.eeo')!
    expect(eeo.store).toBe('permissions')
    expect(eeo.options?.map((option) => option.value)).toEqual(ApplyManifest.shape.eeo.unwrap().options)
    expect(ApplyManifest.parse({}).eeo).toBe(eeo.default as 'from_profile')
    const heard = FIELDS.find((field) => field.key === 'apply.answers.heard_about_us')!
    expect(heard).toMatchObject({ store: 'permissions', type: 'text', required: false, skills: ['apply'] })
    expect(heard.default).toBeUndefined()
  })

  test('holds apply.agreements as a permissions field matching the permissions schema, defaulting to accept', () => {
    const agreements = FIELDS.find((field) => field.key === 'apply.agreements')!
    expect(agreements).toMatchObject({ store: 'permissions', type: 'select', required: false, default: 'accept', skills: ['apply'] })
    expect(agreements.options?.map((option) => option.value)).toEqual(ApplyManifest.shape.agreements.unwrap().options)
    expect(agreements.options?.map((option) => option.label)).toEqual(['Your Agent Accepts Them', 'Ask Me Each Time'])
    expect(ApplyManifest.parse({}).agreements).toBe('accept')
    expect(ApplyManifest.parse({ agreements: 'ask' }).agreements).toBe('ask')
    expect(() => ApplyManifest.parse({ agreements: 'always' })).toThrow()
  })

  test('government_official is a required apply boolean in the eligibility group, listed in missing_fields while blank', () => {
    expect(FIELDS.find((field) => field.key === 'government_official')).toMatchObject({
      store: 'profile', label: 'You Or A Close Relative Is A Government Official', type: 'boolean', required: true,
      skills: ['apply'], group: FIELD_GROUP.eligibility,
    })
    expect(FIELDS.find((field) => field.key === 'government_official')?.help).toContain('state-owned company')
    expect(ProfileUpdate.parse({ government_official: false })).toEqual({ government_official: false })
    expect(ProfileUpdate.parse({ government_official: true })).toEqual({ government_official: true })
    expect(() => ProfileUpdate.parse({ government_official: 'no' })).toThrow()
    expect(keysOf(missingFields(Profile.parse({}), modulesOn('apply')))).toContain('government_official')
    expect(keysOf(missingFields(Profile.parse({ government_official: false }), modulesOn('apply')))).not.toContain('government_official')
    expect(keysOf(missingFields(Profile.parse({}), modulesOn('find')))).not.toContain('government_official')
  })

  test('non_compete is a required apply boolean; postal_code, languages, preferred_name and pronouns are optional', () => {
    expect(FIELDS.find((field) => field.key === 'non_compete')).toMatchObject({
      store: 'profile', type: 'boolean', required: true, skills: ['apply'],
      label: 'Bound By A Non-Compete or Non-Solicitation Agreement',
    })
    expect(FIELDS.find((field) => field.key === 'non_compete')?.default).toBeUndefined()
    for (const [key, type] of [['postal_code', 'text'], ['languages', 'strings'], ['preferred_name', 'text'], ['pronouns', 'text']]) {
      expect(FIELDS.find((field) => field.key === key)).toMatchObject({ store: 'profile', type, required: false })
    }
    expect(ProfileUpdate.parse({ non_compete: false, postal_code: '00000', languages: ['English'], preferred_name: 'Robin', pronouns: 'they/them' }))
      .toEqual({ non_compete: false, postal_code: '00000', languages: ['English'], preferred_name: 'Robin', pronouns: 'they/them' })
    expect(() => ProfileUpdate.parse({ non_compete: 'no' })).toThrow()
    expect(() => ProfileUpdate.parse({ languages: 'English' })).toThrow()
  })

  test('middle_name is an optional apply text field in the contact group, blank by default and never missing', () => {
    expect(FIELDS.find((field) => field.key === 'middle_name')).toMatchObject({
      store: 'profile', type: 'text', required: false, default: '', skills: ['apply'], group: 'Contact', label: 'Middle Name',
    })
    const keys = FIELDS.map((field) => field.key)
    expect(keys.indexOf('middle_name')).toBe(keys.indexOf('name') + 1)
    expect(Profile.parse({}).middle_name).toBe('')
    expect(ProfileUpdate.parse({ middle_name: 'Quinn' })).toEqual({ middle_name: 'Quinn' })
    expect(keysOf(missingFields(Profile.parse({}), modulesOn(...SKILL_MODULES)))).not.toContain('middle_name')
  })

  test('each education entry has an optional gpa text column that reads blank when unset', () => {
    const education = FIELDS.find((field) => field.key === 'education')!
    expect(education.columns?.find((column) => column.key === 'gpa')).toEqual({
      key: 'gpa', label: 'GPA', type: 'text', required: false, placeholder: 'e.g. 3.8/4.0',
    })
    const parsed = Profile.parse({ education: [{ degree: 'BSc', gpa: '3.8/4.0' }, { degree: 'MSc' }] })
    expect(parsed.education.map((entry) => entry.gpa)).toEqual(['3.8/4.0', ''])
    expect(() => ProfileUpdate.parse({ education: [{ degree: 'BSc', gpa: 3.8 }] })).toThrow()
  })

  test('every field has a Title Case label, known skills, and options or columns where its type needs them', () => {
    for (const field of FIELDS) {
      expect(titleCased(field.label)).toBe(true)
      expect(field.skills.length).toBeGreaterThan(0)
      for (const skill of [...field.skills, ...(field.requiredFor ?? [])]) expect(SKILL_MODULES).toContain(skill)
      if (field.type === 'select' || field.type === 'multi-select') expect(field.options?.length).toBeGreaterThan(0)
      if (field.type === 'select' && field.default !== undefined) {
        expect(field.options?.map((option) => option.value)).toContain(field.default as string)
      }
      if (field.type === 'records') expect(field.columns?.length).toBeGreaterThan(0)
    }
  })
})

describe('parsing', () => {
  test('an empty profile leaves every no-default field unset, never false, 0 or "ask"', () => {
    const profile = Profile.parse({})
    for (const key of [...NO_DEFAULT_KEYS, 'work_authorization']) expect(key in profile).toBe(false)
  })

  test('safe defaults stay, and answered no-default fields keep their values, including false and 0', () => {
    const profile = Profile.parse({ sponsorship_required: false, pay_floor: 0, relocation: 'ask' })
    expect(profile).toMatchObject({ sponsorship_required: false, pay_floor: 0, relocation: 'ask', match_strictness: 'balanced' })
    expect(profile.links).toEqual({ linkedin: '', github: '', portfolio: '' })
    expect(() => Profile.parse({ years_experience: -1 })).toThrow()
    expect(() => Profile.parse({ us_person: 'yes' })).toThrow()
  })
})

describe('missingFields', () => {
  const empty = () => Profile.parse({})

  test('reports nothing while every module is off', () => {
    expect(missingFields(empty(), modulesOn())).toEqual([])
  })

  test('reports the find fields when find is on, with label, type, options, help and skills', () => {
    const missing = missingFields(empty(), modulesOn('find'))
    expect(keysOf(missing)).toEqual([
      'citizenship', 'work_authorization', 'sponsorship_required', 'sponsorship_required_future', 'relocation',
      'work_modes', 'countries', 'pay_floor',
    ])
    expect(missing.find((field) => field.key === 'sponsorship_required')).toMatchObject({
      label: 'Needs Visa Sponsorship Now', type: 'boolean', skills: ['find', 'apply'],
    })
    expect(missing.find((field) => field.key === 'pay_floor')?.help).toContain('0 for no minimum')
  })

  test('reports the apply fields when apply is on', () => {
    expect(keysOf(missingFields(empty(), modulesOn('apply')))).toEqual([
      'citizenship', 'work_authorization', 'sponsorship_required', 'sponsorship_required_future', 'relocation',
      'start_date', 'non_compete', 'government_official',
    ])
  })

  test('work_authorization, us_person and relocation are required for find and apply, and false is an answer', () => {
    for (const module of ['find', 'apply']) {
      const missing = keysOf(missingFields({ ...empty(), countries: ['US'] }, modulesOn(module)))
      expect(missing).toEqual(expect.arrayContaining(['work_authorization', 'us_person', 'relocation']))
      const answered = { ...empty(), countries: ['US'], work_authorization: 'US: citizen', us_person: false, relocation: 'no' as const }
      expect(keysOf(missingFields(answered, modulesOn(module))))
        .toEqual(expect.not.arrayContaining(['work_authorization', 'us_person', 'relocation']))
    }
    const blank = { ...empty(), work_authorization: '  ', us_person: true, relocation: 'ask' as const }
    expect(keysOf(missingFields(blank, modulesOn('apply')))).toContain('work_authorization')
  })

  test('us_person is required only while the target countries include the US', () => {
    expect(FIELDS.find((field) => field.key === 'us_person')?.requiredWhen).toEqual({ key: 'countries', includes: 'US' })
    for (const module of ['find', 'apply']) {
      const on = modulesOn(module)
      expect(keysOf(missingFields(empty(), on))).not.toContain('us_person')
      expect(keysOf(missingFields({ ...empty(), countries: ['CA'] }, on))).not.toContain('us_person')
      expect(keysOf(missingFields({ ...empty(), countries: ['CA', 'US'] }, on))).toContain('us_person')
      expect(keysOf(missingFields({ ...empty(), countries: ['US'], us_person: false }, on))).not.toContain('us_person')
    }
    expect(keysOf(missingFields({ ...empty(), countries: ['US'] }, modulesOn('cv')))).not.toContain('us_person')
  })

  test('citizenship is a required find and apply list of ISO codes, entered and validated like countries', () => {
    const spec = FIELDS.find((field) => field.key === 'citizenship')!
    const countries = FIELDS.find((field) => field.key === 'countries')!
    expect(spec).toMatchObject({
      label: 'Citizenship', type: countries.type, required: true, skills: ['find', 'apply'], group: 'Work Eligibility',
      default: [], placeholder: 'ISO codes, e.g. CA',
    })
    const keys = FIELDS.map((field) => field.key)
    expect(keys.indexOf('citizenship')).toBeLessThan(keys.indexOf('work_authorization'))
    expect(ProfileUpdate.parse({ citizenship: ['US', 'CA'] })).toEqual({ citizenship: ['US', 'CA'] })
    for (const value of ['US', [1], true]) {
      expect(() => ProfileUpdate.parse({ citizenship: value })).toThrow()
      expect(() => ProfileUpdate.parse({ countries: value })).toThrow()
    }
    for (const module of ['find', 'apply']) {
      expect(keysOf(missingFields(empty(), modulesOn(module)))).toContain('citizenship')
      expect(keysOf(missingFields({ ...empty(), citizenship: ['US'] }, modulesOn(module)))).not.toContain('citizenship')
    }
  })

  test('visa_type is one of ten types and required only while sponsorship is needed; visa_note is optional text', () => {
    const visa = FIELDS.find((field) => field.key === 'visa_type')!
    expect(visa).toMatchObject({ label: 'Visa Type', type: 'select', required: true, group: 'Work Eligibility' })
    expect(visa.options?.map((option) => option.value)).toEqual([...VISA_TYPES])
    expect(VISA_TYPES).toEqual([
      'none_needed', 'h1b', 'h1b_transfer', 'f1_opt', 'f1_stem_opt', 'o1', 'tn', 'l1', 'green_card_pending', 'other',
    ])
    expect(FIELDS.find((field) => field.key === 'visa_note')).toMatchObject({ type: 'text', required: false, group: 'Work Eligibility' })
    for (const module of ['find', 'apply']) {
      const on = modulesOn(module)
      expect(keysOf(missingFields(empty(), on))).not.toContain('visa_type')
      expect(keysOf(missingFields({ ...empty(), sponsorship_required: false }, on))).not.toContain('visa_type')
      expect(keysOf(missingFields({ ...empty(), sponsorship_required: true }, on))).toContain('visa_type')
      expect(keysOf(missingFields({ ...empty(), sponsorship_required: true, visa_type: 'f1_opt' as const }, on))).not.toContain('visa_type')
    }
    expect(keysOf(missingFields({ ...empty(), sponsorship_required: true }, modulesOn('cv')))).not.toContain('visa_type')
    expect(keysOf(missingFields({ ...empty(), sponsorship_required: true }, modulesOn(...SKILL_MODULES)))).not.toContain('visa_note')
    expect(ProfileUpdate.parse({ visa_type: 'h1b', visa_note: 'Cap-exempt only' })).toEqual({ visa_type: 'h1b', visa_note: 'Cap-exempt only' })
    expect(() => ProfileUpdate.parse({ visa_type: 'h1-b' })).toThrow()
  })

  test('work_authorization asks for the right to work in each searched country', () => {
    const spec = FIELDS.find((field) => field.key === 'work_authorization')!
    expect(spec.placeholder).toContain('US: H-1B, needs sponsorship; Canada: citizen')
    expect(spec.help).toContain('each country you search')
  })

  test('years_experience, heard_about_us and relocation_locations are never required', () => {
    const everyModule = modulesOn(...SKILL_MODULES)
    const missing = keysOf(missingFields(empty(), everyModule))
    expect(keysOf(missingFields({ ...empty(), relocation: 'yes' as const }, everyModule))).not.toContain('relocation_locations')
    for (const key of [
      'years_experience', 'apply.answers.heard_about_us', 'relocation_locations',
      'postal_code', 'languages', 'preferred_name', 'pronouns', 'apply.agreements',
    ]) {
      expect(missing).not.toContain(key)
      expect(FIELDS.find((field) => field.key === key)?.required).toBe(false)
    }
  })

  test('visa_transfer is gone from the schema and the profile', () => {
    expect(FIELDS.map((field) => field.key)).not.toContain('visa_transfer')
    expect(() => ProfileUpdate.parse({ visa_transfer: true })).toThrow()
  })

  test('start_date is a select of START_DATES that still reads a free-text value stored before', () => {
    const spec = FIELDS.find((field) => field.key === 'start_date')!
    expect(spec.type).toBe('select')
    expect(spec.options?.map((option) => option.value)).toEqual([...START_DATES])
    expect(spec.options?.map((option) => option.label)).toEqual(['Immediately', '2 Weeks', '1 Month', '2+ Months'])
    expect(ProfileUpdate.parse({ start_date: '2_weeks' })).toEqual({ start_date: '2_weeks' })
    expect(() => ProfileUpdate.parse({ start_date: 'whenever' })).toThrow()
    expect(Profile.parse({ start_date: 'two weeks after an offer' }).start_date).toBe('two weeks after an offer')
  })

  test('honours the conditional requirements', () => {
    const find = modulesOn('find', 'apply')
    const base = { ...empty(), work_modes: ['onsite'], pay_floor: 90000, sponsorship_required: true }
    const missing = keysOf(missingFields(base, find))
    expect(missing).toEqual(expect.arrayContaining(['locations', 'currency']))

    const answered = { ...base, locations: ['Austin'], currency: 'USD' }
    expect(keysOf(missingFields(answered, find))).toEqual(expect.not.arrayContaining(['locations', 'currency']))

    const relaxed = { ...empty(), work_modes: ['remote'], pay_floor: 0, sponsorship_required: false }
    expect(keysOf(missingFields(relaxed, find))).toEqual(expect.not.arrayContaining([
      'locations', 'currency', 'pay_floor', 'sponsorship_required',
    ]))
  })

  test('an empty string or empty list counts as unanswered; a full profile has nothing missing', () => {
    const blank = { ...fullProfile(), relocation_locations: [], relocation: 'yes' as const, countries: [] }
    expect(keysOf(missingFields(blank, modulesOn('find')))).toEqual(['countries'])
    const answered = Permissions.parse({ modules: { cv: true, find: true, apply: true, interview: true } })
    expect(missingFields(fullProfile(), answered)).toEqual([])
  })
})

describe('missing_fields on the read surfaces', () => {
  let box: Sandbox
  let db: Db

  beforeEach(() => {
    box = sandbox()
    ensureHome(box.home)
    db = migratedDb(box.home)
    writePermissions({ modules: { find: true } }, undefined, permissionsPath(box.home))
    writeProfileFields(db, { fields: { work_authorization: 'Citizen', years_experience: 4 } })
  })

  afterEach(() => {
    db.close()
    box.cleanup()
  })

  const expected = () => keysOf(missingFields(Profile.parse({ work_authorization: 'Citizen', years_experience: 4 }), modulesOn('find')))

  test('get_onboarding_status, GET /api/profile and get_profile return missing_fields', async () => {
    expect(keysOf(onboardingStatus(db, box.home, box.workspace).missing_fields)).toEqual(expected())
    expect(keysOf(missingFields(readProfile(db).profile, modulesOn('find')))).toEqual(expected())

    const response = handleApi(
      { db, home: box.home, workspace: box.workspace },
      { method: 'GET', path: '/api/profile', query: new URLSearchParams(), body: undefined },
    )
    expect(keysOf((response.body as { missing_fields: { key: string }[] }).missing_fields)).toEqual(expected())

    const jobduck = createServer({ home: box.home, workspace: box.workspace })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    const client = new Client({ name: 'jobduck-test', version: '0.0.0' })
    await Promise.all([jobduck.server.connect(serverTransport), client.connect(clientTransport)])
    try {
      for (const tool of ['get_profile', 'get_onboarding_status']) {
        const result = await client.callTool({ name: tool, arguments: {} }) as { content: { text: string }[] }
        expect(keysOf(JSON.parse(result.content[0]!.text).missing_fields)).toEqual(expected())
      }
    } finally {
      await client.close()
      await jobduck.close()
    }
  })
})
