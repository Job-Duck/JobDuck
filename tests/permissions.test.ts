import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'smol-toml'
import { type Sandbox, sandbox } from './helpers'
import {
  AGENT_WORKFLOWS, ApplyManifest, MODULES, Permissions, describeFallback, isModuleEnabled, loadPermissions, parsePermissions, readPermissions,
  DEFAULT_REAPPLY_AFTER_DAYS, readStoredPermissions, sectionOrderFor, serializePermissions,
  TrackSettings, writePermissions,
} from '../src/engine/permissions/permissions'
import {
  CV_SECTIONS, type CvSection, currentMode, DEFAULT_CV_SECTION_ORDER, DEFAULT_JOB_SITE_HOSTS, SETTINGS_MODE_IDS, SETTINGS_MODES, withMode,
} from '../src/engine/permissions/modes'
import { Profile } from '../src/engine/profile/profile'
import { ensureHome, permissionsPath } from '../src/engine/common/paths'
import { effectiveSchedule } from '../src/engine/schedule/settings'

const DEFAULT_CV: Permissions['cv'] = {
  page_limit: 2, section_order_mode: 'agent', section_order: ['summary', 'experience', 'education', 'skills', 'projects'], order_rules: [],
  augment_experience: true, augment_skills: true,
}

const DEFAULT_APPLY: Permissions['apply'] = {
  autonomy: 'auto',
  approvals_before_auto: 10,
  consents: {
    arbitration: true, background_check: true, e_signature: true, marketing_opt_in: true,
  },
  eeo: 'from_profile',
  agreements: 'accept',
  self_id: { gender: 'decline', race: 'decline', veteran_status: 'decline', disability_status: 'decline' },
  ats_accounts: 'reuse',
  email_codes: 'auto_from_mail',
  salary_mode: 'match_scaled',
  salary_fixed_total: 0,
  salary_fixed_base: 0,
  uploads: ['cv', 'cover_letter'],
  cover_letter: 'only_when_required',
  tailor_cv: 'when_bottleneck',
  approve_tailored_cv: true,
  free_text: 'auto_from_profile',
  skip_companies: [],
  max_per_run: 50,
  reapply_after_days: 90,
  marker: true,
  interview_accommodations: 'No',
  knows_employee: 'No',
  answers: {},
}

let box: Sandbox
beforeEach(() => { box = sandbox() })
afterEach(() => box.cleanup())

test('ensureHome creates a private home with the permissions template', () => {
  const { created } = ensureHome()
  expect(created).toEqual([box.home, permissionsPath()])
  expect(statSync(box.home).mode & 0o777).toBe(0o700)
  expect(ensureHome().created).toEqual([])
})

test('ensureHome keeps existing files', () => {
  ensureHome()
  writeFileSync(permissionsPath(), '[modules]\ntrack = true\n')
  ensureHome()
  expect(readFileSync(permissionsPath(), 'utf8')).toBe('[modules]\ntrack = true\n')
})

test('permissions template parses with every module off and the Full Auto defaults', () => {
  ensureHome()
  const permissions = loadPermissions()
  for (const name of MODULES) expect(permissions.modules[name]).toBe(false)
  expect(permissions.apply).toEqual(DEFAULT_APPLY)
  expect(permissions.track).toEqual({ auto_apply_interview_signals: true })
  expect(permissions.cv).toEqual(DEFAULT_CV)
  expect(permissions.schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only', sort_mail: false })
})

test('an empty permissions file gets the same Full Auto defaults', () => {
  expect(parsePermissions('').apply).toEqual(DEFAULT_APPLY)
  expect(parsePermissions('[apply]\n').apply).toEqual(DEFAULT_APPLY)
})

test('isModuleEnabled reflects edits', () => {
  ensureHome()
  const text = readFileSync(permissionsPath(), 'utf8').replace('track = false', 'track = true')
  writeFileSync(permissionsPath(), text)
  expect(isModuleEnabled('track')).toBe(true)
  expect(isModuleEnabled('apply')).toBe(false)
})

test('apply manifest accepts the final schema', () => {
  const ok = parsePermissions([
    '[modules]', 'apply = true',
    '[apply]', 'autonomy = "auto_after_approvals"', 'approvals_before_auto = 5', 'salary_mode = "fixed"',
    'salary_fixed_total = 150000', 'uploads = ["cv", "portfolio"]', 'skip_companies = ["Acme"]', 'marker = false',
    '[apply.consents]', 'background_check = false',
    '[apply.answers]', 'non_compete = "No"',
  ].join('\n'))
  expect(ok.apply.autonomy).toBe('auto_after_approvals')
  expect(ok.apply.approvals_before_auto).toBe(5)
  expect(ok.apply.consents).toEqual({ ...DEFAULT_APPLY.consents, background_check: false })
  expect(ok.apply.uploads).toEqual(['cv', 'portfolio'])
  expect(ok.apply.answers).toEqual({ non_compete: 'No' })
  expect(ok.apply.marker).toBe(false)
  expect(ok.apply.tailor_cv).toBe('when_bottleneck')
})

test('[apply] reapply_after_days defaults to 90 and takes any whole number of days from 0', () => {
  expect(DEFAULT_APPLY.reapply_after_days).toBe(DEFAULT_REAPPLY_AFTER_DAYS)
  for (const days of [0, 1, 365]) {
    const read = readPermissions(`[apply]\nreapply_after_days = ${days}\n`)
    expect(read.warnings).toEqual([])
    expect(read.permissions.apply.reapply_after_days).toBe(days)
  }
})

test('apply manifest input rejects unknown keys and bad values, and a file holding one reads it as the default', () => {
  for (const [bad, key] of [
    ['[apply]\nautonomy = "confirm"\n', 'apply.autonomy'],
    ['[apply]\nautonomy = "yolo"\n', 'apply.autonomy'],
    ['[apply]\neeo = "always"\n', 'apply.eeo'],
    ['[apply.self_id]\ngender = "unknown"\n', 'apply.self_id.gender'],
    ['[apply.self_id]\nveteran_status = true\n', 'apply.self_id.veteran_status'],
    ['[apply.self_id]\ndisability_status = "maybe"\n', 'apply.self_id.disability_status'],
    ['[apply.self_id]\nrace = "martian"\n', 'apply.self_id.race'],
    ['[apply]\nats_accounts = "sometimes"\n', 'apply.ats_accounts'],
    ['[apply]\nsalary_mode = "max"\n', 'apply.salary_mode'],
    ['[apply]\nuploads = ["selfie"]\n', 'apply.uploads'],
    ['[apply]\ncover_letter = "sometimes"\n', 'apply.cover_letter'],
    ['[apply]\ntailor_cv = "maybe"\n', 'apply.tailor_cv'],
    ['[apply]\nfree_text = "draft"\n', 'apply.free_text'],
    ['[apply]\nmax_per_run = 0\n', 'apply.max_per_run'],
    ['[apply]\nreapply_after_days = -1\n', 'apply.reapply_after_days'],
    ['[apply]\nreapply_after_days = 1.5\n', 'apply.reapply_after_days'],
    ['[apply]\nreapply_after_days = "soon"\n', 'apply.reapply_after_days'],
    ['[apply]\nmarker = "yes"\n', 'apply.marker'],
    ['[apply.consents]\narbitration = "yes"\n', 'apply.consents.arbitration'],
    ['[apply.answers]\nrelocation = true\n', 'apply.answers.relocation'],
  ] as const) {
    expect(() => Permissions.parse(parse(bad))).toThrow()
    const read = readPermissions(bad)
    expect(read.warnings.map((warning) => warning.key)).toEqual([key])
    expect(read.permissions.apply).toEqual(DEFAULT_APPLY)
  }
  for (const unknown of [
    '[apply]\nunknown_key = 1\n', '[apply.self_id]\nethnicity = "decline"\n', '[apply.consents]\nsell_my_data = true\n', '[modules]\nteleport = true\n',
  ]) {
    expect(() => Permissions.parse(parse(unknown))).toThrow()
    expect(readPermissions(unknown).warnings).toEqual([])
  }
})

test('a home with no autonomy key reads auto and keeps a confirm_each set in its file', () => {
  expect(parsePermissions('[apply]\n').apply.autonomy).toBe('auto')
  expect(parsePermissions('[apply]\n').apply.free_text).toBe('auto_from_profile')
  expect(parsePermissions('[apply]\nautonomy = "confirm_each"\n').apply.autonomy).toBe('confirm_each')
})

test('self_id defaults every field to decline', () => {
  expect(ApplyManifest.parse({}).self_id).toEqual({ gender: 'decline', race: 'decline', veteran_status: 'decline', disability_status: 'decline' })
})

test('self_id keeps answered and declined fields apart and round-trips with comments', () => {
  const permissions = parsePermissions([
    '[apply]', 'eeo = "from_profile"',
    '[apply.self_id]', 'gender = "female"', 'race = "two_or_more_races"', 'veteran_status = "not_veteran"',
  ].join('\n'))
  expect(permissions.apply.self_id).toEqual({ gender: 'female', race: 'two_or_more_races', veteran_status: 'not_veteran', disability_status: 'decline' })
  const text = serializePermissions(permissions)
  expect(text).toContain('[apply.self_id]')
  expect(text).toContain('gender = "female"  # decline | male | female')
  expect(text).toContain('race = "two_or_more_races"  # decline | american_indian_or_alaskan_native | asian')
  expect(text).toContain('disability_status = "decline"  # decline | yes | no')
  expect(parsePermissions(text).apply.self_id).toEqual(permissions.apply.self_id)
})

test('a gender stored by an earlier version still reads, so an existing file stays valid', () => {
  expect(parsePermissions('[apply.self_id]\ngender = "non_binary"\n').apply.self_id.gender).toBe('non_binary')
})

test('agreements is the one setting for the privacy policy and terms boxes, so [apply.consents] has no key for them', () => {
  const consents = parsePermissions('').apply.consents
  expect(Object.keys(consents).sort()).toEqual(['arbitration', 'background_check', 'e_signature', 'marketing_opt_in'])
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(template).not.toMatch(/^(privacy_policy|terms) =/m)
})

test('a file whose legacy privacy_policy and terms consents are both true and has no agreements reads as agreements = "accept"', () => {
  const permissions = parsePermissions('[apply.consents]\nprivacy_policy = true\nterms = true\narbitration = false\n')
  expect(permissions.apply.agreements).toBe('accept')
  expect(permissions.apply.consents).toEqual({ ...DEFAULT_APPLY.consents, arbitration: false })
})

test('any other legacy privacy_policy and terms combination is dropped without changing agreements', () => {
  for (const [text, agreements] of [
    ['[apply]\nagreements = "ask"\n[apply.consents]\nprivacy_policy = true\n', 'ask'],
    ['[apply]\nagreements = "ask"\n[apply.consents]\nterms = true\n', 'ask'],
    ['[apply.consents]\nprivacy_policy = true\nterms = false\n', DEFAULT_APPLY.agreements],
    ['[apply.consents]\nprivacy_policy = false\nterms = false\n', DEFAULT_APPLY.agreements],
    ['[apply]\nagreements = "ask"\n[apply.consents]\nprivacy_policy = "yes"\nterms = 1\n', 'ask'],
    ['[apply]\nagreements = "ask"\n[apply.consents]\nprivacy_policy = true\nterms = true\n', 'ask'],
    ['[apply]\nagreements = "accept"\n[apply.consents]\nprivacy_policy = false\nterms = false\n', 'accept'],
  ] as const) {
    const permissions = parsePermissions(text)
    expect(permissions.apply.agreements).toBe(agreements)
    expect(permissions.apply.consents).toEqual(DEFAULT_APPLY.consents)
  }
})

test('an unknown consent key beside the legacy ones is ignored while the legacy ones still map to agreements', () => {
  const read = readPermissions('[apply.consents]\nprivacy_policy = true\nterms = true\nsell_my_data = true\n')
  expect(read.warnings).toEqual([])
  expect(read.permissions.apply.agreements).toBe('accept')
  expect(read.permissions.apply.consents).not.toHaveProperty('sell_my_data')
})

test('the next write of a file with legacy consents omits them and keeps the mapped agreements', () => {
  ensureHome()
  writeFileSync(permissionsPath(), '[apply.consents]\nprivacy_policy = true\nterms = true\nbackground_check = true\n')
  const stored = readStoredPermissions()
  writePermissions(stored.permissions, stored.revision)
  const text = readFileSync(permissionsPath(), 'utf8')
  expect(text).not.toMatch(/^(privacy_policy|terms) =/m)
  expect(text).toMatch(/^agreements = "accept"/m)
  expect(text).toMatch(/^background_check = true/m)
  expect(loadPermissions().apply.agreements).toBe('accept')
})

test('the template and the schema agree on every self_id answer and default', () => {
  const template = parsePermissions(readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8'))
  expect(template.apply.self_id).toEqual(ApplyManifest.parse({}).self_id)
})

test('a home with no salary_mode reads match_scaled and keeps a mode set in its file', () => {
  expect(ApplyManifest.parse({}).salary_mode).toBe('match_scaled')
  expect(parsePermissions('[apply]\n').apply.salary_mode).toBe('match_scaled')
  for (const mode of ['leave_blank', 'fixed', 'match_scaled'] as const) {
    expect(parsePermissions(`[apply]\nsalary_mode = "${mode}"\n`).apply.salary_mode).toBe(mode)
  }
  const template = parsePermissions(readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8'))
  expect(template.apply.salary_mode).toBe('match_scaled')
  expect(serializePermissions(template)).toContain('salary_mode = "match_scaled"')
})

test('a file with the removed posting_range_upper reads as match_scaled', () => {
  expect(parsePermissions('[apply]\nsalary_mode = "posting_range_upper"\n').apply.salary_mode).toBe('match_scaled')
  expect(() => ApplyManifest.parse({ salary_mode: 'posting_range_upper' })).toThrow()
})

test('an old salary_floor still loads, is ignored, and the next write drops it and writes match_scaled', () => {
  ensureHome()
  writeFileSync(permissionsPath(), '[apply]\nsalary_mode = "posting_range_upper"\nsalary_floor = 150000\nsalary_fixed_total = 200000\n')
  const stored = readStoredPermissions()
  expect(stored.permissions.apply).not.toHaveProperty('salary_floor')
  expect(stored.permissions.apply.salary_fixed_total).toBe(200000)
  writePermissions(stored.permissions, stored.revision)
  const text = readFileSync(permissionsPath(), 'utf8')
  expect(text).not.toMatch(/salary_floor|posting_range_upper/)
  expect(text).toMatch(/^salary_mode = "match_scaled"/m)
})

test('the template has no posting_range_upper or salary_floor', () => {
  const text = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(text).not.toMatch(/salary_floor|posting_range_upper/)
})

describe('settings modes', () => {
  test('a new home starts as Full Auto, from the schema and from the template', () => {
    expect(currentMode(Permissions.parse({}))).toBe('full_auto')
    expect(currentMode(parsePermissions(readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')))).toBe('full_auto')
  })

  test('the presets cap applications per run at 50, 25 and 10', () => {
    expect(SETTINGS_MODE_IDS.map((id) => SETTINGS_MODES[id].apply.max_per_run)).toEqual([50, 25, 10])
  })

  test('the presets hold the decided values', () => {
    expect(SETTINGS_MODES.balanced.apply).toMatchObject({
      autonomy: 'auto_after_approvals', approvals_before_auto: 10, ats_accounts: 'reuse', email_codes: 'auto_from_mail', eeo: 'decline',
      consents: { background_check: true, e_signature: true, arbitration: false, marketing_opt_in: false },
    })
    expect(SETTINGS_MODES.hands_on).toEqual({
      apply: {
        autonomy: 'confirm_each', max_per_run: 10, ats_accounts: 'never', email_codes: 'ask', salary_mode: 'leave_blank',
        free_text: 'draft_for_approval', cover_letter: 'only_when_required', tailor_cv: 'always', uploads: ['cv'], agreements: 'ask',
        consents: { background_check: false, e_signature: false, arbitration: false, marketing_opt_in: false }, eeo: 'decline',
      },
      track: { auto_apply_interview_signals: false },
    })
  })

  test('every preset parses and reads back as itself', () => {
    for (const id of SETTINGS_MODE_IDS) {
      const settings = Permissions.parse(withMode(Permissions.parse({}), id))
      expect(currentMode(settings)).toBe(id)
    }
  })

  test('a preset leaves settings outside the mode alone', () => {
    const base = parsePermissions('[modules]\napply = true\n[apply]\nskip_companies = ["Acme"]\nmarker = false\n[cv]\npage_limit = 1\n')
    const handsOn = withMode(base, 'hands_on')
    expect(handsOn.modules.apply).toBe(true)
    expect(handsOn.apply.skip_companies).toEqual(['Acme'])
    expect(handsOn.apply.marker).toBe(false)
    expect(handsOn.cv.page_limit).toBe(1)
    expect(base.apply.max_per_run).toBe(50)
  })

  test('upload order does not change the mode', () => {
    expect(currentMode(parsePermissions('[apply]\nuploads = ["cover_letter", "cv"]\n'))).toBe('full_auto')
  })

  test('one setting off every preset reads as custom', () => {
    expect(currentMode(parsePermissions('[apply]\nmax_per_run = 30\n'))).toBe('custom')
    expect(currentMode(withMode(parsePermissions('[track]\nauto_apply_interview_signals = false\n'), 'balanced'))).toBe('balanced')
    expect(currentMode(parsePermissions('[track]\nauto_apply_interview_signals = false\n'))).toBe('custom')
    expect(currentMode({})).toBe('custom')
    expect(currentMode(null)).toBe('custom')
  })
})

test('email_codes defaults to auto_from_mail, as in Full Auto', () => {
  expect(ApplyManifest.parse({}).email_codes).toBe('auto_from_mail')
  expect(parsePermissions('[apply]\n').apply.email_codes).toBe('auto_from_mail')
})

test('email_codes = "ask" round-trips through serializePermissions with its comment', () => {
  const permissions = parsePermissions('[apply]\nemail_codes = "ask"\n')
  expect(permissions.apply.email_codes).toBe('ask')
  const text = serializePermissions(permissions)
  expect(text).toContain('email_codes = "ask"  # ask | auto_from_mail\n')
  expect(parsePermissions(text).apply.email_codes).toBe('ask')
})

test('email_codes rejects an unknown value', () => {
  for (const bad of ['always', 'sms', '', true]) expect(() => ApplyManifest.parse({ email_codes: bad })).toThrow()
  expect(parsePermissions('[apply]\nemail_codes = "auto"\n').apply.email_codes).toBe('auto_from_mail')
})

test('agreements defaults to accept, accepts ask, rejects anything else, and round-trips with its comment', () => {
  expect(parsePermissions('[apply]\n').apply.agreements).toBe('accept')
  const permissions = parsePermissions('[apply]\nagreements = "ask"\n')
  expect(permissions.apply.agreements).toBe('ask')
  const text = serializePermissions(permissions)
  expect(text).toMatch(/^agreements = "ask" {2}# accept \| ask \(accept: the agent accepts the standard application agreements: privacy policy, data processing and terms boxes\)/m)
  expect(parsePermissions(text).apply.agreements).toBe('ask')
  expect(() => ApplyManifest.parse({ agreements: 'always' })).toThrow()
  expect(readPermissions('[apply]\nagreements = "always"\n').warnings).toEqual([{ key: 'apply.agreements', value: 'always', default: 'accept' }])
})

test('the template documents agreements = "accept" with its options', () => {
  const text = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(text).toMatch(/^agreements = "accept" +# accept \| ask/m)
})

test('the template documents email_codes = "auto_from_mail" with its options', () => {
  const text = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(text).toMatch(/^email_codes = "auto_from_mail" +# ask \| auto_from_mail$/m)
})

test('auto_apply_interview_signals defaults to true, parses false and keeps its comment through serializePermissions', () => {
  expect(parsePermissions('').track.auto_apply_interview_signals).toBe(true)
  const permissions = parsePermissions('[track]\nauto_apply_interview_signals = false\n')
  expect(permissions.track.auto_apply_interview_signals).toBe(false)
  const text = serializePermissions(permissions)
  expect(text).toMatch(/^auto_apply_interview_signals = false {2}# record matched interview/m)
  expect(parsePermissions(text).track.auto_apply_interview_signals).toBe(false)
  expect(() => TrackSettings.parse({ auto_apply_interview_signals: 'yes' })).toThrow()
  expect(parsePermissions('[track]\nauto_apply_interview_signals = "yes"\n').track.auto_apply_interview_signals).toBe(true)
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(template).toMatch(/^auto_apply_interview_signals = true +# record matched interview/m)
})

const REMOVED_TRACK_KEYS = [...['url', 'token'].map((part) => `sync_${part}`), `auto_sync_${'minutes'}`]

test('the removed Apps Script keys are not in the declared [track] schema', () => {
  for (const key of REMOVED_TRACK_KEYS) expect(Object.keys(TrackSettings.shape)).not.toContain(key)
  expect(parsePermissions('').track).toEqual({ auto_apply_interview_signals: true })
})

test('a file still holding old keys under [track] parses, and an unknown [track] key survives a write round-trip', () => {
  ensureHome()
  const oldKeys = REMOVED_TRACK_KEYS.map((key, index) => `${key} = ${index === REMOVED_TRACK_KEYS.length - 1 ? '15' : '"x"'}`)
  writeFileSync(permissionsPath(), ['[track]', ...oldKeys, 'auto_apply_interview_signals = false', 'custom_note = "kept"', ''].join('\n'))
  const stored = readStoredPermissions()
  expect(stored.permissions.track).toMatchObject({ auto_apply_interview_signals: false, custom_note: 'kept' })
  const input = { ...stored.permissions, track: { ...stored.permissions.track, auto_apply_interview_signals: true } }
  const written = writePermissions(input, stored.revision)
  expect(written.permissions.track).toMatchObject({ auto_apply_interview_signals: true, custom_note: 'kept' })
  expect(readFileSync(permissionsPath(), 'utf8')).toMatch(/^custom_note = "kept"$/m)
  expect(readStoredPermissions().permissions.track).toMatchObject({ custom_note: 'kept' })
})

test('[schedule] defaults to off at 08:00 in find_only with no host, and checks time, mode and host', () => {
  expect(parsePermissions('').schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only', sort_mail: false })
  const set = parsePermissions('[schedule]\nenabled = true\ntime = "21:05"\nmode = "apply"\nhost = "codex"\n').schedule
  expect(set).toEqual({ enabled: true, time: '21:05', mode: 'apply', sort_mail: false, host: 'codex' })
  for (const bad of [
    'time = "8:00"', 'time = "24:00"', 'time = "08:60"', 'mode = "submit_all"', 'host = "cursor"', 'enabled = "yes"', 'every = 2',
    'sort_mail = "yes"',
  ]) {
    expect(() => Permissions.parse(parse(`[schedule]\n${bad}\n`))).toThrow()
    expect(parsePermissions(`[schedule]\n${bad}\n`).schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only', sort_mail: false })
  }
  const text = serializePermissions(parsePermissions('[schedule]\nmode = "apply"\nhost = "gemini"\n'))
  expect(text).toMatch(/^mode = "apply" {2}# find_only \| apply$/m)
  expect(text).toMatch(/^host = "gemini" {2}# claude \| codex \| gemini$/m)
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(template).toMatch(/^enabled = false +# set by jobduck schedule install/m)
  expect(template).toMatch(/^time = "08:00" +# HH:MM, local time$/m)
  expect(template).toMatch(/^mode = "find_only" +# find_only \| apply$/m)
  expect(parsePermissions(template).schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only', sort_mail: false })
})

const UNREGISTERED_HOST_MESSAGE = 'Invalid option: expected one of "claude"|"codex"|"gemini"'

test('[schedule] sort_mail defaults to false, round-trips through the writer and reaches effectiveSchedule', () => {
  ensureHome()
  const stored = readStoredPermissions()
  expect(stored.permissions.schedule.sort_mail).toBe(false)
  const input = { ...stored.permissions, schedule: { ...stored.permissions.schedule, sort_mail: true, host: 'claude' as const } }
  writePermissions(input, stored.revision)
  expect(readFileSync(permissionsPath(), 'utf8')).toMatch(/^sort_mail = true +# true: the daily scheduled run also sorts job mail/m)
  const reread = readStoredPermissions().permissions.schedule
  expect(reread.sort_mail).toBe(true)
  expect(effectiveSchedule(reread, box.workspace, box.home, box.userHome)).toMatchObject({ sort_mail: true, host: 'claude', host_set: true })
  expect(effectiveSchedule(parsePermissions('').schedule, box.workspace, box.home, box.userHome).sort_mail).toBe(false)
})

test('a [schedule] host that is not a registered id reads as unset with a warning when permissions.toml is loaded', () => {
  ensureHome()
  writeFileSync(permissionsPath(), '[schedule]\nhost = "cursor"\n')
  expect(loadPermissions().schedule).not.toHaveProperty('host')
  expect(readStoredPermissions().warnings).toEqual([{ key: 'schedule.host', value: 'cursor', default: undefined }])
})

test('a [schedule] host that is not a registered id is rejected when permissions are written, leaving the file as it was', () => {
  ensureHome()
  const before = readFileSync(permissionsPath(), 'utf8')
  const stored = readStoredPermissions()
  const input = { ...stored.permissions, schedule: { ...stored.permissions.schedule, host: 'cursor' } }
  expect(() => writePermissions(input, stored.revision)).toThrow(`permission schedule.host: ${UNREGISTERED_HOST_MESSAGE}`)
  expect(readFileSync(permissionsPath(), 'utf8')).toBe(before)
})

test('the profile schema reads cv_files records, links and company stages', () => {
  const profile = Profile.parse({
    company_stages: ['series_a', 'public'], sponsorship_required: true, relocation: 'yes',
    links: { github: 'https://github.com/example' },
    cv_files: [{ match: 'scientist', path: '/cv/scientist.pdf' }, { match: '.*', path: '/cv/general.pdf' }],
  })
  expect(profile.company_stages).toEqual(['series_a', 'public'])
  expect(profile.links.github).toBe('https://github.com/example')
  expect(profile.cv_files.map((file) => file.path)).toEqual(['/cv/scientist.pdf', '/cv/general.pdf'])
  expect(() => Profile.parse({ relocation: 'maybe' })).toThrow()
})

test('interview_accommodations and knows_employee default to "No", keep free text, belong to no mode, and the template documents them', () => {
  const defaults = parsePermissions('').apply
  expect(defaults.interview_accommodations).toBe('No')
  expect(defaults.knows_employee).toBe('No')
  const permissions = parsePermissions('[apply]\ninterview_accommodations = "Yes, a quiet room"\nknows_employee = "Yes, a friend in sales"\n')
  expect(permissions.apply.interview_accommodations).toBe('Yes, a quiet room')
  expect(permissions.apply.knows_employee).toBe('Yes, a friend in sales')
  const text = serializePermissions(permissions)
  expect(text).toContain('interview_accommodations = "Yes, a quiet room"  # answer to "Do you need accommodations for interviews?"\n')
  expect(text).toContain('knows_employee = "Yes, a friend in sales"  # answer to "Do you know or are you related to anyone who works here?"\n')
  expect(parsePermissions(text).apply).toEqual(permissions.apply)
  for (const id of SETTINGS_MODE_IDS) {
    expect(SETTINGS_MODES[id].apply).not.toHaveProperty('interview_accommodations')
    expect(SETTINGS_MODES[id].apply).not.toHaveProperty('knows_employee')
    expect(currentMode(withMode(permissions, id))).toBe(id)
  }
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(template).toMatch(/^interview_accommodations = "No" +# answer to "Do you need accommodations for interviews\?"$/m)
  expect(template).toMatch(/^knows_employee = "No" +# answer to "Do you know or are you related to anyone who works here\?"$/m)
})

describe('a value this binary does not accept', () => {
  const NEWER_FILE = '[modules]\ntrack = true\n[apply]\nsalary_mode = "future_mode"\nmax_per_run = 7\n'

  test('falls back to that key\'s default, keeps the rest of the file and returns a warning naming key, value and default', () => {
    const read = readPermissions(NEWER_FILE)
    expect(read.permissions.apply.salary_mode).toBe('match_scaled')
    expect(read.permissions.apply.max_per_run).toBe(7)
    expect(read.permissions.modules.track).toBe(true)
    expect(read.warnings).toEqual([{ key: 'apply.salary_mode', value: 'future_mode', default: 'match_scaled' }])
    expect(describeFallback(read.warnings[0]!)).toBe(
      'apply.salary_mode = "future_mode" is not a value this version accepts; using the default "match_scaled"',
    )
    expect(parsePermissions(NEWER_FILE).apply.salary_mode).toBe('match_scaled')
  })

  test('a wrong type, a bad list item and a nested value each fall back on their own', () => {
    const read = readPermissions([
      '[apply]', 'marker = "yes"', 'uploads = ["cv", "selfie"]', 'skip_companies = ["Acme"]',
      '[apply.self_id]', 'race = "martian"', 'gender = "female"',
      '[schedule]', 'host = "cursor"', 'time = "21:05"',
    ].join('\n'))
    expect(read.permissions.apply.marker).toBe(true)
    expect(read.permissions.apply.uploads).toEqual(['cv', 'cover_letter'])
    expect(read.permissions.apply.skip_companies).toEqual(['Acme'])
    expect(read.permissions.apply.self_id).toMatchObject({ race: 'decline', gender: 'female' })
    expect(read.permissions.schedule).toEqual({ enabled: false, time: '21:05', mode: 'find_only', sort_mail: false })
    expect(read.warnings).toEqual(expect.arrayContaining([
      { key: 'apply.marker', value: 'yes', default: true },
      { key: 'apply.uploads', value: ['cv', 'selfie'], default: ['cv', 'cover_letter'] },
      { key: 'apply.self_id.race', value: 'martian', default: 'decline' },
      { key: 'schedule.host', value: 'cursor', default: undefined },
    ]))
    expect(read.warnings).toHaveLength(4)
    expect(describeFallback({ key: 'schedule.host', value: 'cursor', default: undefined })).toBe(
      'schedule.host = "cursor" is not a value this version accepts; leaving it unset',
    )
  })

  test('unknown keys stay tolerated without a warning, at the top level and inside a table', () => {
    const read = readPermissions('[mail]\nlabel = "x"\n[apply]\nnew_setting = 1\n[apply.consents]\nsell_my_data = true\n')
    expect(read.warnings).toEqual([])
    expect(read.permissions.apply).not.toHaveProperty('new_setting')
    expect(read.permissions.apply.consents).toEqual(DEFAULT_APPLY.consents)
  })

  test('only a file that is not valid TOML still fails', () => {
    expect(() => readPermissions('[apply\nsalary_mode = ')).toThrow()
  })

  test('loading from disk and the stored read carry the fallback, and saving keeps the raw value the reader did not understand', () => {
    ensureHome()
    writeFileSync(permissionsPath(), `${NEWER_FILE}new_setting = "kept"\n`)
    expect(loadPermissions().apply.salary_mode).toBe('match_scaled')
    const stored = readStoredPermissions()
    expect(stored.warnings).toEqual([{ key: 'apply.salary_mode', value: 'future_mode', default: 'match_scaled' }])
    const written = writePermissions({ ...stored.permissions, apply: { ...stored.permissions.apply, max_per_run: 9 } }, stored.revision)
    const text = readFileSync(permissionsPath(), 'utf8')
    expect(text).toMatch(/^salary_mode = "future_mode"/m)
    expect(text).toMatch(/^new_setting = "kept"$/m)
    expect(text).toMatch(/^max_per_run = 9/m)
    expect(written.permissions.apply.salary_mode).toBe('match_scaled')
    expect(written.warnings).toEqual(stored.warnings)
  })

  test('a caller that sets the key it fell back on writes its own value', () => {
    ensureHome()
    writeFileSync(permissionsPath(), NEWER_FILE)
    const stored = readStoredPermissions()
    writePermissions({ ...stored.permissions, apply: { ...stored.permissions.apply, salary_mode: 'fixed' } }, stored.revision)
    expect(readFileSync(permissionsPath(), 'utf8')).toMatch(/^salary_mode = "fixed"/m)
    expect(readStoredPermissions().warnings).toEqual([])
  })
})

describe('[cv] CV Tailoring', () => {
  const EDUCATION_FIRST: CvSection[] = ['summary', 'education', 'experience', 'projects', 'skills']
  const SKILLS_FIRST: CvSection[] = ['summary', 'skills', 'experience', 'projects', 'education']
  const rulesFile = [
    '[cv]', 'section_order_mode = "rules"', 'page_limit = 1',
    '[[cv.order_rules]]', 'title_keywords = ["Scientist", "research"]', `order = ${JSON.stringify(EDUCATION_FIRST)}`,
    '[[cv.order_rules]]', 'title_keywords = ["scientist", "engineer"]', `order = ${JSON.stringify(SKILLS_FIRST)}`, '',
  ].join('\n')

  test('an empty file reads agent mode, the default order, no rules and 2 pages', () => {
    expect(parsePermissions('').cv).toEqual(DEFAULT_CV)
    expect(DEFAULT_CV_SECTION_ORDER).toEqual([...CV_SECTIONS])
  })

  test('augment_experience and augment_skills are booleans on by default; a value that is not one reads as true with a warning', () => {
    expect(parsePermissions('[cv]\naugment_experience = false\naugment_skills = false\n').cv)
      .toMatchObject({ augment_experience: false, augment_skills: false })
    const read = readPermissions('[cv]\naugment_experience = "no"\naugment_skills = 0\npage_limit = 1\n')
    expect(read.permissions.cv).toMatchObject({ augment_experience: true, augment_skills: true, page_limit: 1 })
    expect(read.warnings).toEqual([
      { key: 'cv.augment_experience', value: 'no', default: true },
      { key: 'cv.augment_skills', value: 0, default: true },
    ])
  })

  test('the template documents every [cv] key and reads as the defaults', () => {
    const text = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
    expect(parsePermissions(text).cv).toEqual(DEFAULT_CV)
    expect(text).toMatch(/^section_order_mode = "agent" +# agent \| rules/m)
    expect(text).toMatch(/^# \[\[cv\.order_rules\]\]$/m)
  })

  test('rules mode reads rules and page_limit', () => {
    const read = readPermissions(rulesFile)
    expect(read.warnings).toEqual([])
    expect(read.permissions.cv.order_rules).toEqual([
      { title_keywords: ['Scientist', 'research'], order: EDUCATION_FIRST },
      { title_keywords: ['scientist', 'engineer'], order: SKILLS_FIRST },
    ])
    expect(read.permissions.cv.page_limit).toBe(1)
  })

  test('sectionOrderFor returns the first matching rule, case-insensitive, else the default, and null in agent mode', () => {
    const cv = parsePermissions(rulesFile).cv
    expect(sectionOrderFor(cv, 'Research Scientist')).toEqual(EDUCATION_FIRST)
    expect(sectionOrderFor(cv, 'SENIOR SCIENTIST')).toEqual(EDUCATION_FIRST)
    expect(sectionOrderFor(cv, 'Software Engineer')).toEqual(SKILLS_FIRST)
    expect(sectionOrderFor(cv, 'Product Manager')).toEqual(DEFAULT_CV.section_order)
    expect(sectionOrderFor(cv, '')).toEqual(DEFAULT_CV.section_order)
    expect(sectionOrderFor({ ...cv, section_order_mode: 'agent' }, 'Research Scientist')).toBeNull()
  })

  test('the returned order is a copy, so changing it leaves the settings alone', () => {
    const cv = parsePermissions(rulesFile).cv
    sectionOrderFor(cv, 'Research Scientist')!.reverse()
    expect(cv.order_rules[0]!.order).toEqual(EDUCATION_FIRST)
  })

  test.each([
    ['[cv]\nsection_order_mode = "magic"\n', 'cv.section_order_mode', 'agent'],
    ['[cv]\nsection_order = ["summary", "experience"]\n', 'cv.section_order', DEFAULT_CV.section_order],
    ['[cv]\nsection_order = ["summary", "summary", "experience", "education", "skills"]\n', 'cv.section_order', DEFAULT_CV.section_order],
    ['[cv]\nsection_order = ["summary", "experience", "education", "skills", "hobbies"]\n', 'cv.section_order', DEFAULT_CV.section_order],
    ['[cv]\npage_limit = 4\n', 'cv.page_limit', 2],
    ['[[cv.order_rules]]\ntitle_keywords = []\norder = ["summary", "education", "experience", "projects", "skills"]\n', 'cv.order_rules', []],
    ['[[cv.order_rules]]\ntitle_keywords = ["scientist"]\norder = ["education"]\n', 'cv.order_rules', []],
  ])('a malformed value falls back to its default with a warning: %p', (text, key, fallback) => {
    const read = readPermissions(text)
    expect(read.warnings.map((warning) => warning.key)).toEqual([key])
    expect(read.warnings[0]!.default).toEqual(fallback)
    expect(describeFallback(read.warnings[0]!)).toContain(key)
  })

  test('the writer keeps an unknown mode and a malformed rule it fell back from', () => {
    ensureHome()
    const malformed = '[cv]\nsection_order_mode = "magic"\nnext_version_key = "kept"\n\n[[cv.order_rules]]\ntitle_keywords = []\norder = ["skills"]\n'
    writeFileSync(permissionsPath(), malformed)
    const stored = readStoredPermissions()
    writePermissions({ ...stored.permissions, cv: { ...stored.permissions.cv, page_limit: 3 } }, stored.revision)
    const raw = parse(readFileSync(permissionsPath(), 'utf8')) as { cv: Record<string, unknown> }
    expect(raw.cv).toMatchObject({
      page_limit: 3, section_order_mode: 'magic', next_version_key: 'kept', order_rules: [{ title_keywords: [], order: ['skills'] }],
    })
  })

  test('rules written from the dashboard round-trip as [[cv.order_rules]] tables', () => {
    ensureHome()
    const stored = readStoredPermissions()
    const cv = { ...stored.permissions.cv, section_order_mode: 'rules', order_rules: [{ title_keywords: ['scientist'], order: EDUCATION_FIRST }] }
    const written = writePermissions({ ...stored.permissions, cv }, stored.revision)
    expect(written.warnings).toEqual([])
    expect(written.permissions.cv).toMatchObject(cv)
    const text = readFileSync(permissionsPath(), 'utf8')
    expect(text).toMatch(/\n\n\[\[cv\.order_rules\]\]\n/)
    expect(text).toMatch(/^section_order_mode = "rules" +# agent \| rules/m)
  })

  test('the writer refuses a malformed rule sent by the dashboard', () => {
    ensureHome()
    const stored = readStoredPermissions()
    const cv = { ...stored.permissions.cv, order_rules: [{ title_keywords: [], order: EDUCATION_FIRST }] }
    expect(() => writePermissions({ ...stored.permissions, cv }, stored.revision)).toThrow()
  })
})

describe('[find] job sites', () => {
  const DEFAULTS = ['boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com']

  test('a file that never set the list reads the three default job boards', () => {
    expect(DEFAULT_JOB_SITE_HOSTS).toEqual(DEFAULTS)
    expect(readPermissions('').permissions.find.job_sites).toEqual(DEFAULTS)
    expect(readPermissions('[find]\n').permissions.find.job_sites).toEqual(DEFAULTS)
  })

  test('a saved list is kept as it is, an empty one and an unknown host included', () => {
    expect(readPermissions('[find]\njob_sites = ["jobs.lever.co"]\n').permissions.find.job_sites).toEqual(['jobs.lever.co'])
    expect(readPermissions('[find]\njob_sites = []\n').permissions.find.job_sites).toEqual([])
    expect(readPermissions('[find]\njob_sites = ["jobs.example.com", "jobs.lever.co"]\n').permissions.find.job_sites)
      .toEqual(['jobs.example.com', 'jobs.lever.co'])
  })

  test('a list that is not all text reads as the defaults with a warning, and a save keeps the stored value', () => {
    ensureHome()
    writeFileSync(permissionsPath(), '[find]\njob_sites = "greenhouse"\n')
    const stored = readStoredPermissions()
    expect(stored.permissions.find.job_sites).toEqual(DEFAULTS)
    expect(stored.warnings.map((warning) => warning.key)).toEqual(['find.job_sites'])
    writePermissions({ ...stored.permissions, apply: { ...stored.permissions.apply, max_per_run: 9 } }, stored.revision)
    expect(readFileSync(permissionsPath(), 'utf8')).toMatch(/^job_sites = "greenhouse"/m)
  })

  test('turning one board off saves the rest, and a later read never adds it back', () => {
    ensureHome()
    const stored = readStoredPermissions()
    const kept = DEFAULTS.filter((host) => host !== 'jobs.lever.co')
    writePermissions({ ...stored.permissions, find: { job_sites: kept } }, stored.revision)
    expect(parse(readFileSync(permissionsPath(), 'utf8')).find).toEqual({ job_sites: kept })
    expect(loadPermissions().find.job_sites).toEqual(kept)
  })

  test('the template ships the three defaults', () => {
    const template = parse(readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')) as { find: unknown }
    expect(template.find).toEqual({ job_sites: DEFAULTS })
  })
})

describe('[agent] Agent', () => {
  const blank = Object.fromEntries(AGENT_WORKFLOWS.map((workflow) => [workflow, { model: '', effort: '' }])) as Permissions['agent']

  test('a blank file and the template read a blank model and effort for every workflow', () => {
    expect(parsePermissions('').agent).toEqual(blank)
    expect(parsePermissions(readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')).agent).toEqual(blank)
  })

  test('a model and effort the agent offers round-trip through the writer and the lenient read', () => {
    ensureHome()
    const stored = readStoredPermissions()
    const input = { ...stored.permissions, schedule: { ...stored.permissions.schedule, host: 'claude' }, agent: { augment: { model: 'fable', effort: 'high' } } }
    writePermissions(input, stored.revision)
    const text = readFileSync(permissionsPath(), 'utf8')
    expect(text).toMatch(/^\[agent\.augment\]$/m)
    expect(text).toMatch(/^model = "fable" +# the model for augment runs/m)
    const read = readPermissions(text)
    expect(read.warnings).toEqual([])
    expect(read.permissions.agent).toEqual({ augment: { model: 'fable', effort: 'high' } })
  })

  test('an unknown model or effort reads as blank with a warning, never failing the file', () => {
    const read = readPermissions('[agent.augment]\nmodel = "gpt-5"\neffort = "turbo"\n[cv]\npage_limit = 1\n')
    expect(read.permissions.agent).toEqual(blank)
    expect(read.permissions.cv.page_limit).toBe(1)
    expect(read.warnings).toEqual([
      { key: 'agent.augment.model', value: 'gpt-5', default: '' },
      { key: 'agent.augment.effort', value: 'turbo', default: '' },
    ])
  })

  test("a model or effort the [schedule] host agent does not offer is refused on save", () => {
    ensureHome()
    const stored = readStoredPermissions()
    const codex = { ...stored.permissions.schedule, host: 'codex' }
    expect(() => writePermissions({ ...stored.permissions, schedule: codex, agent: { augment: { model: 'fable', effort: '' } } }, stored.revision))
      .toThrow('codex does not offer model "fable"')
    expect(() => writePermissions({ ...stored.permissions, agent: { augment: { model: 'opus', effort: 'turbo' } } }, stored.revision))
      .toThrow('does not offer effort "turbo"')
  })
})
