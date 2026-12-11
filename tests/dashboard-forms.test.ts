import { describe, expect, test } from 'bun:test'
import { SENIORITIES } from '../src/engine/posting/fields'
import { allChecked, customCheck, customOptions, setAllChecked, toggleChecked } from '../web/src/lib/checks'
import { numberText, parseNumberText } from '../web/src/lib/number-input'
import {
  changedFields, fieldOf, fromYesNo, PROFILE_GROUPS, SENIORITY, SETTINGS_GROUPS, SETTINGS_TABS, settingsTab, settingsTabLabel, visibleSettingsGroups, visibleSettingsTabs, visibleFields, withField, YES_NO, yesNoOf,
  type Field, type Group,
} from '../web/src/lib/forms'
import * as forms from '../web/src/lib/forms'
import * as wizard from '../web/src/lib/wizard'
import { changedSettingLabels, currentMode, MODE_CHOICES, modeChoices, withSettingsMode } from '../web/src/lib/settings-modes'
import { Settings } from '../src/engine/settings/settings'
import { CV_SECTIONS, type CvSection, DEFAULT_CV_SECTION_ORDER, normalizeJobSiteHost, SETTINGS_MODES } from '../src/engine/settings/modes'
import {
  keywordsFromText, keywordsText, moveSection, newOrderRule, ORDER_MODE_CHOICES, orderModeOf, orderRulesOf, PAGE_CHOICES, SECTION_LABELS, sectionOrderOf,
} from '../web/src/lib/cv-tailoring'
import { ApplyManifest, SELF_ID_CHOICES, SELF_ID_KEYS, type SelfIdKey } from '../src/engine/settings/settings'
import { EEO_MODES, EEO_OPTIONS, MATCH_STRICTNESS, RELOCATION_CHOICES, PROFILE_FIELDS, FIELD_GROUPS, type FieldSpec } from '../src/engine/profile/profile-fields'

const titleCased = (text: string) =>
  text.split(/[\s-]+/).filter((word) => word !== 'or' && /^\p{L}/u.test(word)).every((word) => /^\p{Lu}/u.test(word))

const MODES = ['remote', 'hybrid', 'onsite']
const profileFields = () => PROFILE_GROUPS.flatMap((group) => group.fields)
const profileField = (key: string): Field | undefined => profileFields().find((field) => field.key === key)
const SPECS: readonly FieldSpec[] = PROFILE_FIELDS
const spec = (key: string) => SPECS.find((field) => field.key === key)!

describe('Title Case', () => {
  test('every profile and settings group title and field label is Title Case', () => {
    const groups: Group[] = [...PROFILE_GROUPS, ...SETTINGS_GROUPS]
    const texts = groups.flatMap((group) => [
      group.title,
      ...group.fields.flatMap((field) => [field.label, ...(field.columns ?? []).map((column) => column.label)]),
    ])
    expect(texts.filter((text) => !titleCased(text))).toEqual([])
  })
})

describe('profile fields come from the schema', () => {
  test('the Profile tab renders exactly the schema profile keys, once each', () => {
    const rendered = profileFields().map((field) => field.key)
    const schema = SPECS.filter((field) => field.store === 'profile').map((field) => field.key)
    expect(new Set(rendered).size).toBe(rendered.length)
    expect([...rendered].sort()).toEqual([...schema].sort())
  })

  test('groups follow the schema group order and carry its labels', () => {
    const order = PROFILE_GROUPS.map((group) => FIELD_GROUPS.indexOf(group.title as (typeof FIELD_GROUPS)[number]))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    for (const field of profileFields()) expect(field.label).toBe(spec(field.key).label)
  })

  test('the web keeps no option list of its own for match strictness, relocation or work modes', () => {
    for (const name of ['MATCH_STRICTNESS', 'RELOCATION_CHOICES', 'WORK_MODES']) {
      expect(name in forms).toBe(false)
      expect(name in wizard).toBe(false)
    }
  })

  test('relocation options are the schema choices', () => {
    expect(profileField('relocation')?.options?.map(([value]) => value)).toEqual([...RELOCATION_CHOICES])
  })

  test('the background and writing editors replace the old markdown sections', () => {
    for (const key of ['summary', 'experience', 'projects', 'education', 'skills', 'writing_style', 'fixed_facts', 'career_dna']) {
      expect(profileField(key)).toBeDefined()
    }
    expect(profileField('summary')?.type).toBe('textarea')
    expect(profileField('career_dna')).toMatchObject({ type: 'textarea', label: 'Career DNA' })
    expect(profileField('skills')?.type).toBe('tags')
  })

  test('record columns typed as string lists edit one item per line', () => {
    const lines = (key: string) => profileField(key)?.columns?.filter((column) => column.lines).map((column) => column.name)
    expect(lines('experience')).toEqual(['bullets'])
    expect(lines('projects')).toEqual(['stack', 'bullets'])
    expect(lines('education')).toEqual([])
  })

  test('a field with a condition shows only while the condition holds', () => {
    const eligibility = PROFILE_GROUPS.find((group) => group.fields.some((field) => field.key === 'relocation_locations'))!
    const shown = (draft: Record<string, unknown>) => visibleFields(eligibility, draft).map((field) => field.key)
    expect(shown({})).not.toContain('relocation_locations')
    expect(shown({ relocation: 'yes' })).toContain('relocation_locations')
  })
})

describe('no-default booleans', () => {
  test('render as a Yes / No choice, never a checkbox', () => {
    const booleans = SPECS.filter((field) => field.type === 'boolean')
    expect(booleans.length).toBeGreaterThan(0)
    for (const field of booleans) expect(fieldOf(field).type).toBe('yesno')
    expect(YES_NO.map(([, label]) => label)).toEqual(['Yes', 'No'])
  })

  test('stay unanswered until picked', () => {
    expect(yesNoOf(undefined)).toBeUndefined()
    expect(yesNoOf(true)).toBe('yes')
    expect(yesNoOf(false)).toBe('no')
    expect(fromYesNo('no')).toBe(false)
  })

  test('an untouched one is left out of the save, a picked one is saved', () => {
    const original = { name: 'Avery Example' }
    expect(changedFields({ ...original, sponsorship_required: undefined }, original)).toEqual({})
    const field = profileField('sponsorship_required')!
    expect(changedFields(withField(original, field, fromYesNo('no')), original)).toEqual({ sponsorship_required: false })
  })
})

describe('changedFields', () => {
  test('sends only the top-level fields that changed', () => {
    const original = { name: 'Avery Example', links: { github: '' }, skills: ['Go'] }
    const draft = { ...original, links: { github: 'https://github.com/avery-example' }, skills: ['Go'] }
    expect(changedFields(draft, original)).toEqual({ links: { github: 'https://github.com/avery-example' } })
  })
})

describe('profile target fields', () => {
  test('locations use the location combobox', () => {
    expect(profileField('locations')).toMatchObject({ label: 'Cities or Regions', type: 'locations' })
  })

  test('seniority uses the career track picker over backend seniorities', () => {
    expect(profileField('seniority')?.type).toBe('seniority')
    expect([...SENIORITY]).toEqual([...SENIORITIES])
  })

  test('match strictness is a select over the profile schema values', () => {
    const field = profileField('match_strictness')
    expect(field).toMatchObject({ type: 'select', label: 'How Closely Jobs Must Match' })
    expect(field?.options?.map(([value]) => value)).toEqual([...MATCH_STRICTNESS])
  })

  test('job sites is a list of Site URL and Note rows', () => {
    const field = profileField('job_sites')
    expect(field).toMatchObject({ type: 'list', label: 'Job Sites', addLabel: 'Add a job site' })
    expect(field?.columns?.map(({ name, label }) => [name, label])).toEqual([['url', 'Site URL'], ['note', 'Note']])
    expect(field?.help).toContain('browser')
  })

  test('work modes offer Any and the pay floor label names the base salary', () => {
    expect(profileField('work_modes')).toMatchObject({ type: 'checks', anyLabel: 'Any' })
    expect(profileField('work_modes')?.options?.map(([value]) => value)).toEqual(MODES)
    expect(profileField('pay_floor')?.label).toBe('Minimum Annual Salary (Base)')
  })
})

describe('settings apply fields', () => {
  test('apply.email_codes is a select offering ask first, then auto_from_mail', () => {
    const field = SETTINGS_GROUPS.flatMap((group) => group.fields).find((f) => f.key === 'apply.email_codes')
    expect(field?.type).toBe('select')
    expect(field?.options).toEqual([['ask', 'Stop and ask me'], ['auto_from_mail', 'Read the code from my mail']])
  })

  test('apply.reapply_after_days is a number of at least 0 on the Applications tab Applying card', () => {
    const applying = SETTINGS_GROUPS.find((group) => group.title === 'Applying')!
    expect(applying.tab).toBe('applications')
    const field = applying.fields.find((f) => f.key === 'apply.reapply_after_days')
    expect(field).toMatchObject({ label: 'Reapply After (Days)', type: 'number', min: 0 })
    expect(field?.help).toContain('applied to again after this many days')
  })

  test('apply.skill_years is a select of Since First Use, then Overall, on the Applying card, with help for each', () => {
    const applying = SETTINGS_GROUPS.find((group) => group.title === 'Applying')!
    const field = applying.fields.find((f) => f.key === 'apply.skill_years')
    expect(field).toMatchObject({ label: 'Years Of A Skill', type: 'select' })
    expect(field?.options).toEqual([['since_first_use', 'Since First Use'], ['overall', 'Overall']])
    expect(field?.options?.map(([value]) => value)).toEqual([...ApplyManifest.shape.skill_years.unwrap().options])
    expect(field?.help).toContain("Since First Use counts from each skill's first-use date")
    expect(field?.help).toContain('Overall uses your total Years Of Experience, for when your CV leaves out older roles')
  })
})

describe('page accounts', () => {
  const fieldsOn = (tab: string) => SETTINGS_GROUPS.filter((group) => group.tab === tab).flatMap((group) => group.fields)

  test('the Applications tab edits [track] mail_account and the Networking tab the three [network] accounts, in Title Case', () => {
    const pick = ({ key, label, type }: Field) => ({ key, label, type })
    expect(fieldsOn('applications').filter((field) => field.key.endsWith('_account')).map(pick)).toEqual([
      { key: 'track.mail_account', label: 'Mail Account', type: 'email' },
    ])
    expect(fieldsOn('network').filter((field) => field.key.endsWith('_account')).map(pick)).toEqual([
      { key: 'network.mail_account', label: 'Mail Account', type: 'email' },
      { key: 'network.linkedin_account', label: 'LinkedIn Profile', type: 'url' },
      { key: 'network.x_account', label: 'X Handle', type: undefined },
    ])
    expect(SETTINGS_GROUPS.filter((group) => group.tab === 'general').flatMap((group) => group.fields)
      .filter((field) => field.key.endsWith('_account'))).toEqual([])
  })

  test('each account field says the agent checks it before acting and that its feature is blocked until it is set', () => {
    const accounts = SETTINGS_GROUPS.flatMap((group) => group.fields).filter((field) => field.key.endsWith('_account'))
    expect(accounts).toHaveLength(4)
    for (const field of accounts) {
      expect(field.help).toMatch(/^The agent checks it is signed in to this .+ before it .+ in your name; .+ blocked until it is set\.$/)
      expect(titleCased(field.label)).toBe(true)
    }
  })

  test('a draft with the accounts set is accepted by the settings schema', () => {
    let draft = Settings.parse({ modules: { track: true, network: true } }) as unknown as Record<string, unknown>
    const values: Record<string, string> = {
      'track.mail_account': 'you@example.com', 'network.mail_account': 'you@example.com',
      'network.linkedin_account': 'https://www.linkedin.com/in/your-name', 'network.x_account': '@your_handle',
    }
    for (const field of SETTINGS_GROUPS.flatMap((group) => group.fields).filter((candidate) => candidate.key in values)) {
      draft = withField(draft, field, values[field.key])
    }
    const parsed = Settings.parse(draft)
    expect(parsed.track.mail_account).toBe('you@example.com')
    expect(parsed.network).toMatchObject({ mail_account: 'you@example.com', linkedin_account: 'https://www.linkedin.com/in/your-name', x_account: '@your_handle' })
  })
})

describe('profile middle name and GPA', () => {
  test('the Profile tab edits middle_name beside the name and a GPA column on each education entry', () => {
    expect(profileField('middle_name')).toMatchObject({ label: 'Middle Name', autocomplete: 'additional-name' })
    expect(profileField('education')?.columns?.map((column) => column.name)).toContain('gpa')
    expect(profileField('education')?.columns?.find((column) => column.name === 'gpa')).toMatchObject({ label: 'GPA', placeholder: 'e.g. 3.8/4.0' })
  })
})

describe('settings standard answers', () => {
  const group = SETTINGS_GROUPS.find((candidate) => candidate.title === 'Form Answers')!
  const standard = ['apply.interview_accommodations', 'apply.knows_employee']

  test('interview accommodations and knowing an employee are text fields in Form Answers on the Applications tab, in Title Case', () => {
    expect(group.tab).toBe('applications')
    expect(group.fields.filter(({ key }) => standard.includes(key)).map(({ key, label, type }) => ({ key, label, type }))).toEqual([
      { key: 'apply.interview_accommodations', label: 'Do You Need Accommodations For Interviews?', type: 'text' },
      { key: 'apply.knows_employee', label: 'Do You Know Or Are You Related To Anyone Who Works Here?', type: 'text' },
    ])
    for (const field of group.fields) expect(titleCased(field.label)).toBe(true)
  })

  test('show whatever the modules, prefilled with the "No" default', () => {
    expect(visibleSettingsGroups('applications', { modules: { apply: false } }).map(({ title }) => title)).toContain('Form Answers')
    const draft = Settings.parse({ modules: { apply: true } }) as unknown as Record<string, unknown>
    expect(visibleFields(group, draft).filter(({ key }) => standard.includes(key))).toHaveLength(2)
    expect(draft.apply).toMatchObject({ interview_accommodations: 'No', knows_employee: 'No' })
  })
})

describe('settings salary fields', () => {
  const salary = SETTINGS_GROUPS.find((group) => group.title === 'Salary Questions')!
  const shown = (mode: string) => visibleFields(salary, { modules: { apply: true }, apply: { salary_mode: mode } }).map((f) => f.key)
  const amounts = ['apply.salary_fixed_total', 'apply.salary_fixed_base']

  test('salary_mode offers match_scaled first, then leave_blank and fixed, matching the schema', () => {
    const field = salary.fields.find((f) => f.key === 'apply.salary_mode')
    expect(field?.options).toEqual([
      ['match_scaled', 'Scale within the posted range by my match score'],
      ['leave_blank', 'Leave blank; ask me when required'],
      ['fixed', 'Fixed numbers'],
    ])
    expect(field?.options?.map(([value]) => value).sort()).toEqual([...ApplyManifest.shape.salary_mode.unwrap().options].sort())
  })

  test('no field reads the removed salary_floor', () => {
    expect(salary.fields.map((f) => f.key)).not.toContain('apply.salary_floor')
  })

  test('Total Compensation and Base Salary show only for fixed', () => {
    expect(shown('match_scaled').filter((key) => amounts.includes(key))).toEqual([])
    expect(shown('leave_blank').filter((key) => amounts.includes(key))).toEqual([])
    expect(shown('fixed')).toEqual(expect.arrayContaining(amounts))
  })
})

describe('settings mode picker', () => {
  const saved = () => Settings.parse({ modules: { apply: true }, apply: { skip_companies: ['Acme'] } }) as unknown as Record<string, unknown>

  test('offers Full Auto, Balanced and Hands-On with one line each, in Title Case', () => {
    expect(MODE_CHOICES.map((choice) => choice.title)).toEqual(['Full Auto', 'Balanced', 'Hands-On', 'Custom'])
    for (const choice of MODE_CHOICES) {
      expect(titleCased(choice.title)).toBe(true)
      expect(choice.description).not.toContain('\n')
      expect(choice.description.length).toBeGreaterThan(0)
    }
  })

  test('a new home shows Full Auto and no Custom option', () => {
    expect(currentMode(saved())).toBe('full_auto')
    expect(modeChoices(saved()).map((choice) => choice.value)).toEqual(['full_auto', 'balanced', 'hands_on'])
  })

  test('picking a mode fills the draft with its preset and leaves other settings alone', () => {
    const draft = withSettingsMode(saved(), 'hands_on')
    expect(currentMode(draft)).toBe('hands_on')
    expect(draft).toMatchObject({ apply: SETTINGS_MODES.hands_on.apply, track: SETTINGS_MODES.hands_on.track })
    expect(draft).toMatchObject({ modules: { apply: true }, apply: { skip_companies: ['Acme'], marker: true } })
    expect(currentMode(withSettingsMode(draft, 'balanced'))).toBe('balanced')
  })

  test('picking Custom or an unknown value changes nothing', () => {
    const draft = saved()
    expect(withSettingsMode(draft, 'custom')).toBe(draft)
    expect(withSettingsMode(draft, 'turbo')).toBe(draft)
  })

  test('a draft that matches no preset shows Custom as an option', () => {
    const draft = withField(saved(), { key: 'apply.max_per_run', label: 'Most Applications Per Run' }, 30)
    expect(currentMode(draft)).toBe('custom')
    expect(modeChoices(draft).map((choice) => choice.value)).toContain('custom')
  })

  test('the Mode card sits on the Applications tab, where every setting a mode sets lives', () => {
    expect(forms.MODE_TAB).toBe('applications')
    const tabOf = new Map(SETTINGS_GROUPS.flatMap((group) => group.fields.map((field) => [field.key, group.tab] as const)))
    const presetKeys = Object.values(SETTINGS_MODES).flatMap((preset) =>
      Object.entries(preset).flatMap(([section, values]) => Object.keys(values).map((key) => `${section}.${key}`)))
    const shown = presetKeys.filter((key) => tabOf.has(key))
    expect(shown.length).toBeGreaterThan(0)
    expect(shown.filter((key) => tabOf.get(key) !== forms.MODE_TAB)).toEqual([])
  })

  test('the fields a mode changed are named as changed', () => {
    const original = saved()
    expect(changedSettingLabels(original, original)).toEqual([])
    const changed = changedSettingLabels(withSettingsMode(original, 'balanced'), original)
    expect(changed).toEqual(expect.arrayContaining([
      'Before Submitting', 'Most Applications Per Run', 'Demographic Questions', 'Arbitration Agreements', 'Marketing Emails',
    ]))
    expect(changed).not.toContain('Job-Site Accounts')
    expect(changed).not.toContain('Companies Never To Apply To')
  })
})

describe('settings self-identification fields', () => {
  const applying = SETTINGS_GROUPS.find((group) => group.title === 'Form Answers')!
  const selfIdField = (key: SelfIdKey) => applying.fields.find((f) => f.key === `apply.self_id.${key}`)
  const draft = (eeo: string) => ({ modules: { apply: true }, apply: { eeo } })

  test('each field offers exactly the schema choices, with the Greenhouse wording, declining last', () => {
    for (const key of SELF_ID_KEYS) {
      const field = selfIdField(key)
      expect(field?.type).toBe('select')
      expect(field?.options?.map(([value]) => value).sort()).toEqual([...SELF_ID_CHOICES[key]].sort())
      expect(field?.options?.at(-1)?.[0]).toBe('decline')
    }
    expect(selfIdField('veteran_status')?.options).toEqual([
      ['veteran', 'I identify as one or more of the classifications of a protected veteran'],
      ['not_veteran', 'I am not a protected veteran'],
      ['decline', "I don't wish to answer"],
    ])
  })

  test('the demographic questions policy offers the schema EEO modes with their schema labels', () => {
    const eeo = applying.fields.find((f) => f.key === 'apply.eeo')
    expect(eeo?.options?.map(([value]) => value)).toEqual([...EEO_MODES])
    expect(eeo?.options).toEqual(EEO_OPTIONS.map(({ value, label }) => [value, label]))
  })

  test('the fields show only when demographic questions are answered from settings', () => {
    const shown = (eeo: string) => visibleFields(applying, draft(eeo)).map((f) => f.key).filter((k) => k.startsWith('apply.self_id.'))
    expect(shown('decline')).toEqual([])
    expect(shown('from_profile')).toEqual(SELF_ID_KEYS.map((key) => `apply.self_id.${key}`))
  })
})

describe('settings groups', () => {
  test('every group names a tab that exists and every tab holds a group', () => {
    const ids: string[] = SETTINGS_TABS.map(([id]) => id)
    expect(SETTINGS_GROUPS.filter((group) => !ids.includes(group.tab))).toEqual([])
    expect(ids.filter((id) => !SETTINGS_GROUPS.some((group) => group.tab === id))).toEqual([])
  })

  test('the groups land in the agreed tabs', () => {
    const titlesIn = (tab: string) => SETTINGS_GROUPS.filter((group) => group.tab === tab).map((group) => group.title)
    expect(SETTINGS_TABS).toEqual([['general', 'General'], ['applications', 'Applications'], ['jobs', 'Jobs'], ['cvs', 'CVs'], ['network', 'Networking']])
    expect(titlesIn('general')).toEqual(['Modules', 'Agent And Scheduled Runs'])
    expect(titlesIn('applications')).toEqual(['Applying', 'Salary Questions', 'Consents It May Give', 'Form Answers', 'Email Tracking'])
    expect(titlesIn('jobs')).toEqual(['Career DNA', 'Search Targets', 'Job Sites'])
    expect(titlesIn('cvs')).toEqual(['CV Tailoring', 'Profile Augmentation'])
    expect(titlesIn('network')).toEqual(['Networking'])
  })

  test('Profile Augmentation holds the two [cv] augment switches, shown only while the cv module is on', () => {
    const group = SETTINGS_GROUPS.find((candidate) => candidate.title === 'Profile Augmentation')!
    expect(group.fields.map((field) => [field.key, field.label, field.type])).toEqual([
      ['cv.augment_experience', 'Augment Experience', 'switch'],
      ['cv.augment_skills', 'Augment Skills', 'switch'],
    ])
    expect(group.when!({ modules: { cv: false } })).toBe(false)
    expect(group.when!({ modules: { cv: true } })).toBe(true)
    const keys = group.fields.map((field) => field.key.replace('cv.', ''))
    expect(Object.keys(Settings.parse({}).cv)).toEqual(expect.arrayContaining(keys))
  })

  test('Email Tracking holds a Sort Mail Daily switch for [schedule] sort_mail, shown with the group while track is on', () => {
    const group = SETTINGS_GROUPS.find((candidate) => candidate.title === 'Email Tracking')!
    const field = group.fields.find((candidate) => candidate.key === 'schedule.sort_mail')!
    expect([field.label, field.type, field.when]).toEqual(['Sort Mail Daily', 'switch', undefined])
    expect(field.help).toContain('scheduled runs on')
    expect(field.help).toContain('mail connector')
    expect(group.when!({ modules: { track: false } })).toBe(false)
    expect(group.when!({ modules: { track: true } })).toBe(true)
    expect(Object.keys(Settings.parse({}).schedule)).toContain('sort_mail')
    expect(withField({ schedule: { enabled: true } }, field, true)).toEqual({ schedule: { enabled: true, sort_mail: true } })
  })

  test('Job Sites offers a checkbox per default job board, shown only while the find module is on', () => {
    const group = SETTINGS_GROUPS.find((candidate) => candidate.title === 'Job Sites')!
    const [field] = group.fields
    expect([field!.key, field!.type]).toEqual(['find.job_sites', 'checks'])
    expect(field!.options?.map(([host]) => host)).toEqual(['boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com'])
    expect(field!.options?.map(([, label]) => label)).toEqual([
      'Greenhouse (boards.greenhouse.io)', 'Lever (jobs.lever.co)', 'Ashby (jobs.ashbyhq.com)',
    ])
    expect(group.when!({ modules: { find: false } })).toBe(false)
    expect(group.when!({ modules: { find: true } })).toBe(true)
    expect(field!.options?.map(([host]) => host)).toEqual(Settings.parse({}).find.job_sites)
  })

  test("Job Boards takes the user's own board through the host rule the settings schema uses", () => {
    const field = SETTINGS_GROUPS.find((candidate) => candidate.title === 'Job Sites')!.fields[0]!
    expect([field.allowCustom, field.normalize, field.addLabel]).toEqual([true, normalizeJobSiteHost, 'Add A Job Board'])
    const known = field.options!.map(([host]) => host)
    expect(customCheck('https://www.Wellfound.com/jobs', known, field.normalize!, field.placeholder!)).toEqual({ value: 'wellfound.com' })
    expect(Settings.parse({ find: { job_sites: [...known, 'wellfound.com'] } }).find.job_sites).toEqual([...known, 'wellfound.com'])
  })

  test('each page tab lists only the groups visible for the draft, and is labelled like its page', () => {
    const on = { modules: { find: true, apply: true, track: true, cv: true } }
    expect(visibleSettingsGroups('jobs', on).map(({ title }) => title)).toEqual(['Career DNA', 'Search Targets', 'Job Sites'])
    expect(visibleSettingsGroups('jobs', { modules: { find: false } }).map(({ title }) => title)).toEqual(['Career DNA', 'Search Targets'])
    expect(visibleSettingsGroups('applications', { modules: { track: true } }).map(({ title }) => title)).toEqual(['Form Answers', 'Email Tracking'])
    expect(['applications', 'jobs', 'cvs'].map((tab) => settingsTabLabel(tab as 'applications'))).toEqual(['Applications', 'Jobs', 'CVs'])
  })

  test('a tab with no visible group is hidden and its selection falls back to General', () => {
    const off = { modules: { find: false, apply: false, track: false, cv: false } }
    expect(visibleSettingsTabs(off).map(([id]) => id)).toEqual(['general', 'applications', 'jobs'])
    expect(settingsTab('cvs', off)).toBe('general')
    expect(settingsTab('applications', off)).toBe('applications')
    const on = { modules: { find: true, apply: true, track: true, cv: true } }
    expect(visibleSettingsTabs(on)).toHaveLength(4)
    expect(visibleSettingsTabs({ modules: { ...on.modules, network: true } }).map(([id]) => id))
      .toEqual(['general', 'applications', 'jobs', 'cvs', 'network'])
    expect(settingsTab('network', on)).toBe('general')
    expect(settingsTab('jobs', on)).toBe('jobs')
    expect(settingsTab(null, on)).toBe('general')
  })

  test('the US questionnaire and the agreements sit in Form Answers, apart from Applying', () => {
    const keys = (title: string) => SETTINGS_GROUPS.find((group) => group.title === title)!.fields.map((f) => f.key)
    expect(keys('Form Answers')).toEqual(expect.arrayContaining(['apply.agreements', 'apply.eeo', ...SELF_ID_KEYS.map((key) => `apply.self_id.${key}`)]))
    expect(keys('Applying').some((key) => key === 'apply.agreements' || key === 'apply.eeo' || key.startsWith('apply.self_id.'))).toBe(false)
  })

  test('Before Submitting offers auto first as Submit on its own', () => {
    const field = SETTINGS_GROUPS.find((group) => group.title === 'Applying')!.fields.find((f) => f.key === 'apply.autonomy')
    expect(field?.options?.[0]).toEqual(['auto', 'Submit on its own'])
  })

  test('approving a tailored CV is a Title Case switch in Applying, on by default', () => {
    const field = SETTINGS_GROUPS.find((group) => group.title === 'Applying')!.fields
      .find((f) => f.key === 'apply.approve_tailored_cv')
    expect(field?.type).toBe('switch')
    expect(field?.label).toBe('Approve A Tailored CV Before It Is Submitted')
    expect(ApplyManifest.parse({}).approve_tailored_cv).toBe(true)
  })
})

describe('CV Tailoring tab', () => {
  const group = SETTINGS_GROUPS.find((candidate) => candidate.title === 'CV Tailoring')!
  const cvDraft = (cv: Record<string, unknown>) => ({ modules: { cv: true }, cv })
  const shown = (cv: Record<string, unknown>) => visibleFields(group, cvDraft(cv)).map((field) => field.label)

  test('it sits in the CVs tab, drawn by its own card, shown with the cv module', () => {
    expect(group.tab).toBe('cvs')
    expect(group.view).toBe('cv-tailoring')
    expect(visibleSettingsTabs(cvDraft({})).map(([, label]) => label)).toContain('CVs')
    expect(visibleSettingsTabs({ modules: { cv: false } }).map(([, label]) => label)).not.toContain('CVs')
  })

  test('agent mode shows Max Pages and Section Order; rules mode adds the default order and the rules', () => {
    expect(shown({ section_order_mode: 'agent' })).toEqual(['Max Pages', 'Section Order'])
    expect(shown({ section_order_mode: 'rules' })).toEqual(['Max Pages', 'Section Order', 'Default Order', 'Order Rules'])
  })

  test('the toggle offers Let the Agent Decide and Use My Rules, and Max Pages 1 to 3', () => {
    expect(ORDER_MODE_CHOICES).toEqual([['agent', 'Let the Agent Decide'], ['rules', 'Use My Rules']])
    expect(PAGE_CHOICES).toEqual([['1', '1 Page'], ['2', '2 Pages'], ['3', '3 Pages']])
    expect(orderModeOf('rules')).toBe('rules')
    expect(orderModeOf(undefined)).toBe('agent')
    expect(CV_SECTIONS.map((section) => SECTION_LABELS[section]).every(titleCased)).toBe(true)
  })

  test('moving a section swaps it with its neighbour, and a move past either end changes nothing', () => {
    const order: CvSection[] = [...DEFAULT_CV_SECTION_ORDER]
    expect(moveSection(order, 2, -1)).toEqual(['summary', 'education', 'experience', 'skills', 'projects'])
    expect(moveSection(order, 0, 1)).toEqual(['experience', 'summary', 'education', 'skills', 'projects'])
    expect(moveSection(order, 0, -1)).toEqual(order)
    expect(moveSection(order, 4, 1)).toEqual(order)
    expect(order).toEqual([...DEFAULT_CV_SECTION_ORDER])
  })

  test('a stored order or rule list that is not valid shows as the default', () => {
    expect(sectionOrderOf(['summary', 'education', 'experience', 'projects', 'skills'])).toEqual(['summary', 'education', 'experience', 'projects', 'skills'])
    expect(sectionOrderOf(['summary'])).toEqual([...DEFAULT_CV_SECTION_ORDER])
    expect(sectionOrderOf(undefined)).toEqual([...DEFAULT_CV_SECTION_ORDER])
    expect(orderRulesOf(undefined)).toEqual([])
    expect(orderRulesOf([{ title_keywords: ['scientist', 3], order: ['skills'] }])).toEqual([{ title_keywords: ['scientist'], order: [...DEFAULT_CV_SECTION_ORDER] }])
    expect(newOrderRule()).toEqual({ title_keywords: [], order: [...DEFAULT_CV_SECTION_ORDER] })
  })

  test('keywords are comma-separated text', () => {
    expect(keywordsFromText(' Scientist, research ,, ')).toEqual(['Scientist', 'research'])
    expect(keywordsFromText('')).toEqual([])
    expect(keywordsText(['scientist', 'research'])).toBe('scientist, research')
  })

  test('a draft edited by the tab is accepted by the settings schema', () => {
    const cv = {
      page_limit: 1, section_order_mode: 'rules' as const, section_order: moveSection([...DEFAULT_CV_SECTION_ORDER], 2, -1),
      order_rules: [{ ...newOrderRule(), title_keywords: keywordsFromText('scientist, research') }],
      augment_experience: false,
      augment_skills: true,
    }
    expect(Settings.parse({ cv }).cv).toEqual(cv)
  })
})

describe('check group helpers', () => {
  test('allChecked is true only when every known option is on', () => {
    expect(allChecked(['hybrid', 'remote', 'onsite'], MODES)).toBe(true)
    expect(allChecked(['remote', 'hybrid'], MODES)).toBe(false)
    expect(allChecked([], [])).toBe(false)
  })

  test('toggleChecked keeps option order and unknown saved values', () => {
    expect(toggleChecked(['onsite', 'legacy'], MODES, 'remote', true)).toEqual(['remote', 'onsite', 'legacy'])
    expect(toggleChecked(['remote', 'onsite'], MODES, 'remote', false)).toEqual(['onsite'])
  })

  test('setAllChecked selects or clears every known option and keeps unknown values', () => {
    expect(setAllChecked(['legacy', 'hybrid'], MODES, true)).toEqual([...MODES, 'legacy'])
    expect(setAllChecked(['legacy', 'hybrid'], MODES, false)).toEqual(['legacy'])
  })
})

describe('number boxes', () => {
  const NO_MAX = Infinity

  test('clearing the box unsets the field', () => {
    expect(parseNumberText('', 0, NO_MAX)).toBeUndefined()
    expect(parseNumberText('  ', 1, NO_MAX)).toBeUndefined()
  })

  test('a typed 0 is kept as 0', () => {
    expect(parseNumberText('0', 0, NO_MAX)).toBe(0)
  })

  test('typed values are clamped to the bounds', () => {
    expect(parseNumberText('-5', 0, NO_MAX)).toBe(0)
    expect(parseNumberText('12', 1, 10)).toBe(10)
    expect(parseNumberText('7', 1, 10)).toBe(7)
  })

  test('a stored 0 shows as 0 and an unset value shows empty', () => {
    expect(numberText(0)).toBe('0')
    expect(numberText(42000)).toBe('42000')
    expect(numberText(undefined)).toBe('')
    expect(numberText('12')).toBe('')
  })

  test('a cleared profile number is not sent as a change', () => {
    expect(changedFields({ years_experience: undefined }, { years_experience: 3 })).toEqual({})
  })
})

describe('checks with entries the user adds', () => {
  const known = ['boards.greenhouse.io', 'jobs.lever.co']

  test('an entry is added as its normalized form', () => {
    expect(customCheck('www.ycombinator.com/jobs', known, normalizeJobSiteHost, 'wellfound.com')).toEqual({ value: 'ycombinator.com' })
  })

  test('an invalid entry is refused with what to try', () => {
    expect(customCheck('not a board', known, normalizeJobSiteHost, 'wellfound.com')).toEqual({ error: '"not a board" is not valid. Try wellfound.com.' })
  })

  test('an entry already listed, built in or added, is refused', () => {
    expect(customCheck('https://jobs.lever.co/acme', known, normalizeJobSiteHost, 'wellfound.com')).toEqual({ error: 'jobs.lever.co is already in the list.' })
    expect(customCheck('WELLFOUND.com', [...known, 'wellfound.com'], normalizeJobSiteHost, 'wellfound.com')).toEqual({ error: 'wellfound.com is already in the list.' })
  })

  test('custom options keep an unchecked entry already shown and add saved ones outside the known options', () => {
    expect(customOptions(['jobs.lever.co', 'wellfound.com'], known, [])).toEqual(['wellfound.com'])
    expect(customOptions(['jobs.lever.co'], known, ['wellfound.com'])).toEqual(['wellfound.com'])
    expect(customOptions(['example.com', 'wellfound.com'], known, ['wellfound.com'])).toEqual(['wellfound.com', 'example.com'])
    expect(customOptions([], known, [])).toEqual([])
  })

  test('checking an added entry appends it after the known options, unchecking drops it from the value', () => {
    expect(toggleChecked(['jobs.lever.co'], known, 'wellfound.com', true)).toEqual(['jobs.lever.co', 'wellfound.com'])
    expect(toggleChecked(['jobs.lever.co', 'wellfound.com'], known, 'wellfound.com', false)).toEqual(['jobs.lever.co'])
  })
})
