import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { parse } from 'smol-toml'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { TEMPLATES } from '../src/assets'
import { ApplyManifest, Permissions, writePermissions } from '../src/config/permissions'
import { ProfileFrontMatter, ProfileFrontMatterUpdate, parseProfile, updateProfile } from '../src/config/profile'
import { PROFILE_FIELDS, SKILL_MODULES, missingFields, type FieldSpec } from '../src/config/profile-fields'
import { handleApi } from '../src/dashboard/api'
import { createServer } from '../src/mcp/server'
import { onboardingStatus } from '../src/onboarding/status'
import { ensureHome, permissionsPath, profilePath } from '../src/paths'

const FIELDS: readonly FieldSpec[] = PROFILE_FIELDS
const NO_DEFAULT_KEYS = [
  'sponsorship_required', 'sponsorship_required_future', 'visa_transfer', 'us_person', 'relocation', 'years_experience', 'pay_floor',
]
const titleCased = (text: string) =>
  text.split(/[\s-]+/).filter((word) => /^\p{L}/u.test(word)).every((word) => /^\p{Lu}/u.test(word))

const flatKeys = (value: Record<string, unknown>, prefix = ''): string[] => Object.entries(value).flatMap(([key, item]) =>
  item !== null && typeof item === 'object' && !Array.isArray(item)
    ? flatKeys(item as Record<string, unknown>, `${prefix}${key}.`)
    : [`${prefix}${key}`])

const fullProfile = () => ProfileFrontMatter.parse(Object.fromEntries(FIELDS.filter((field) => field.store === 'profile' && !field.key.includes('.'))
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
  test('defines every profile front-matter key once, and ProfileFrontMatter is built from it', () => {
    const keys = FIELDS.map((field) => field.key)
    expect(new Set(keys).size).toBe(keys.length)
    const profileKeys = FIELDS.filter((field) => field.store === 'profile').map((field) => field.key)
    expect(flatKeys(fullProfile()).sort()).toEqual([...profileKeys].sort())
    expect(Object.keys(ProfileFrontMatterUpdate.shape).sort()).toEqual([...new Set(profileKeys.map((key) => key.split('.')[0]!))].sort())
  })

  test('holds apply.eeo and apply.answers.heard_about_us as permissions fields matching the permissions schema', () => {
    const eeo = FIELDS.find((field) => field.key === 'apply.eeo')!
    expect(eeo.store).toBe('permissions')
    expect(eeo.options?.map((option) => option.value)).toEqual(ApplyManifest.shape.eeo.unwrap().options)
    expect(ApplyManifest.parse({}).eeo).toBe(eeo.default as 'decline')
    const heard = FIELDS.find((field) => field.key === 'apply.answers.heard_about_us')!
    expect(heard).toMatchObject({ store: 'permissions', type: 'text', required: true, skills: ['apply'] })
    expect(heard.default).toBeUndefined()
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
    const { frontMatter } = parseProfile('')
    for (const key of [...NO_DEFAULT_KEYS, 'work_authorization']) expect(key in frontMatter).toBe(false)
  })

  test('safe defaults stay, and answered no-default fields keep their values, including false and 0', () => {
    const { frontMatter } = parseProfile('+++\nsponsorship_required = false\npay_floor = 0\nrelocation = "ask"\n+++\n')
    expect(frontMatter).toMatchObject({ sponsorship_required: false, pay_floor: 0, relocation: 'ask', match_strictness: 'balanced' })
    expect(frontMatter.links).toEqual({ linkedin: '', github: '', portfolio: '' })
    expect(() => parseProfile('+++\nyears_experience = -1\n+++\n')).toThrow()
    expect(() => parseProfile('+++\nus_person = "yes"\n+++\n')).toThrow()
  })

  test('the template parses to no value for any no-default field', () => {
    const raw = parse(/^\+\+\+\n([\s\S]*?)\n\+\+\+/.exec(TEMPLATES['profile.md']!)![1]!) as Record<string, unknown>
    const noDefault = FIELDS.filter((field) => field.store === 'profile' && field.default === undefined).map((field) => field.key)
    expect(noDefault).toEqual(expect.arrayContaining([...NO_DEFAULT_KEYS, 'work_authorization']))
    for (const key of noDefault) expect(key in raw).toBe(false)
    for (const key of noDefault) expect(TEMPLATES['profile.md']).toMatch(new RegExp(`^# ${key} = `, 'm'))
  })
})

describe('missingFields', () => {
  const empty = () => ProfileFrontMatter.parse({})

  test('reports nothing while every module is off', () => {
    expect(missingFields(empty(), modulesOn())).toEqual([])
  })

  test('reports the find fields when find is on, with label, type, options, help and skills', () => {
    const missing = missingFields(empty(), modulesOn('find'))
    expect(keysOf(missing)).toEqual([
      'work_authorization', 'sponsorship_required', 'sponsorship_required_future', 'relocation', 'years_experience',
      'work_modes', 'countries', 'pay_floor',
    ])
    expect(missing.find((field) => field.key === 'relocation')).toMatchObject({
      label: 'Open To Relocating', type: 'select', skills: ['find', 'apply'],
      options: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'ask', label: 'Ask me each time' }],
    })
    expect(missing.find((field) => field.key === 'pay_floor')?.help).toContain('0 for no minimum')
  })

  test('reports the apply fields, including the permissions answer, when apply is on', () => {
    expect(keysOf(missingFields(empty(), modulesOn('apply')))).toEqual([
      'work_authorization', 'sponsorship_required', 'sponsorship_required_future', 'us_person', 'relocation',
      'start_date', 'years_experience', 'apply.answers.heard_about_us',
    ])
    const answered = Permissions.parse({ modules: { apply: true }, apply: { answers: { heard_about_us: 'Company website' } } })
    expect(keysOf(missingFields(empty(), answered))).not.toContain('apply.answers.heard_about_us')
  })

  test('honours the conditional requirements', () => {
    const find = modulesOn('find', 'apply')
    const base = { ...empty(), relocation: 'yes' as const, work_modes: ['onsite'], pay_floor: 90000, sponsorship_required: true }
    const missing = keysOf(missingFields(base, find))
    expect(missing).toEqual(expect.arrayContaining(['relocation_locations', 'locations', 'currency', 'visa_transfer']))

    const answered = { ...base, relocation_locations: ['Berlin'], locations: ['Austin'], currency: 'USD', visa_transfer: true }
    expect(keysOf(missingFields(answered, find))).toEqual(expect.not.arrayContaining(['relocation_locations', 'locations', 'currency', 'visa_transfer']))

    const relaxed = { ...empty(), relocation: 'ask' as const, work_modes: ['remote'], pay_floor: 0, sponsorship_required: false }
    expect(keysOf(missingFields(relaxed, find))).toEqual(expect.not.arrayContaining([
      'relocation', 'relocation_locations', 'locations', 'currency', 'visa_transfer', 'pay_floor', 'sponsorship_required',
    ]))
  })

  test('visa_transfer is required for apply only', () => {
    const profile = { ...empty(), sponsorship_required: true }
    expect(keysOf(missingFields(profile, modulesOn('find')))).not.toContain('visa_transfer')
    expect(keysOf(missingFields(profile, modulesOn('apply')))).toContain('visa_transfer')
  })

  test('an empty string or empty list counts as unanswered; a full profile has nothing missing', () => {
    const blank = { ...fullProfile(), work_authorization: '  ', countries: [] }
    expect(keysOf(missingFields(blank, modulesOn('find')))).toEqual(['work_authorization', 'countries'])
    const answered = Permissions.parse({ modules: { cv: true, find: true, apply: true, interview: true }, apply: { answers: { heard_about_us: 'A friend' } } })
    expect(missingFields(fullProfile(), answered)).toEqual([])
  })
})

describe('missing_fields on the read surfaces', () => {
  let box: Sandbox

  beforeEach(() => {
    box = sandbox()
    ensureHome(box.home)
    writePermissions({ modules: { find: true } }, undefined, permissionsPath(box.home))
    updateProfile({ frontMatter: { work_authorization: 'Citizen', years_experience: 4 } }, profilePath(box.home))
  })

  afterEach(() => box.cleanup())

  const expected = () => keysOf(missingFields(parseProfile(TEMPLATES['profile.md']!).frontMatter, modulesOn('find')))
    .filter((key) => key !== 'work_authorization' && key !== 'years_experience')

  test('get_onboarding_status, GET /api/profile and get_profile return missing_fields', async () => {
    expect(keysOf(onboardingStatus(box.home, box.workspace).missing_fields)).toEqual(expected())

    const db = migratedDb(box.home)
    try {
      const response = handleApi(
        { db, home: box.home, workspace: box.workspace },
        { method: 'GET', path: '/api/profile', query: new URLSearchParams(), body: undefined },
      )
      expect(keysOf((response.body as { missing_fields: { key: string }[] }).missing_fields)).toEqual(expected())
    } finally {
      db.close()
    }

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
