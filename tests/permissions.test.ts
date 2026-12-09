import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { ZodError, z } from 'zod'
import { type Sandbox, sandbox } from './helpers'
import {
  AUTONOMY_MODES, ApplyManifest, DEFAULT_DAILY_SEND_CAP, DEFAULT_NO_REPLY_DAYS, MAX_DAILY_SEND_CAP, MAX_NO_REPLY_DAYS, MIN_DAILY_SEND_CAP,
  MIN_NO_REPLY_DAYS, MODULES, NETWORK_SEND_MODES, NetworkSettings, RELEASED_MODULES, type Permissions, isModuleEnabled, loadPermissions, parsePermissions, readStoredPermissions, serializePermissions,
  TrackSettings, writePermissions,
} from '../src/engine/permissions/permissions'
import { Profile } from '../src/engine/profile/profile'
import { ensureHome, permissionsPath } from '../src/engine/common/paths'

const SAFE_APPLY: Permissions['apply'] = {
  autonomy: 'confirm_each',
  approvals_before_auto: 10,
  consents: {
    arbitration: false, background_check: false, e_signature: false, marketing_opt_in: false,
  },
  eeo: 'decline',
  agreements: 'ask',
  self_id: { gender: 'decline', race: 'decline', veteran_status: 'decline', disability_status: 'decline' },
  ats_accounts: 'never',
  email_codes: 'ask',
  salary_mode: 'leave_blank',
  salary_floor: 0,
  salary_fixed_total: 0,
  salary_fixed_base: 0,
  uploads: ['cv'],
  cover_letter: 'only_when_required',
  tailor_cv: 'never',
  free_text: 'draft_for_approval',
  skip_companies: [],
  max_per_run: 10,
  marker: true,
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

test('permissions template parses with every module off and safe defaults', () => {
  ensureHome()
  const permissions = loadPermissions()
  for (const name of MODULES) expect(permissions.modules[name]).toBe(false)
  expect(permissions.apply).toEqual(SAFE_APPLY)
  expect(permissions.track).toEqual({ auto_apply_interview_signals: false })
  expect(permissions.cv).toEqual({ page_limit: 2 })
  expect(permissions.schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only' })
  expect(permissions.network).toEqual({ daily_send_cap: DEFAULT_DAILY_SEND_CAP, no_reply_days: DEFAULT_NO_REPLY_DAYS, send_mode: 'approve_each' })
})

test('an empty permissions file gets the same safe defaults', () => {
  expect(parsePermissions('').apply).toEqual(SAFE_APPLY)
  expect(parsePermissions('[apply]\n').apply).toEqual(SAFE_APPLY)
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
    '[apply.consents]', 'background_check = true',
    '[apply.answers]', 'non_compete = "No"',
  ].join('\n'))
  expect(ok.apply.autonomy).toBe('auto_after_approvals')
  expect(ok.apply.approvals_before_auto).toBe(5)
  expect(ok.apply.consents).toEqual({ ...SAFE_APPLY.consents, background_check: true })
  expect(ok.apply.uploads).toEqual(['cv', 'portfolio'])
  expect(ok.apply.answers).toEqual({ non_compete: 'No' })
  expect(ok.apply.marker).toBe(false)
  expect(ok.apply.tailor_cv).toBe('never')
})

test('apply manifest rejects unknown keys and bad values', () => {
  for (const bad of [
    '[apply]\nautonomy = "confirm"\n',
    '[apply]\nautonomy = "yolo"\n',
    '[apply]\nunknown_key = 1\n',
    '[apply]\neeo = "always"\n',
    '[apply.self_id]\ngender = "unknown"\n',
    '[apply.self_id]\nveteran_status = true\n',
    '[apply.self_id]\ndisability_status = "maybe"\n',
    '[apply.self_id]\nrace = "martian"\n',
    '[apply.self_id]\nethnicity = "decline"\n',
    '[apply]\nats_accounts = "sometimes"\n',
    '[apply]\nsalary_mode = "max"\n',
    '[apply]\nuploads = ["selfie"]\n',
    '[apply]\ncover_letter = "sometimes"\n',
    '[apply]\ntailor_cv = "maybe"\n',
    '[apply]\nfree_text = "draft"\n',
    '[apply]\nmax_per_run = 0\n',
    '[apply]\nmarker = "yes"\n',
    '[apply.consents]\nsell_my_data = true\n',
    '[apply.consents]\narbitration = "yes"\n',
    '[apply.answers]\nrelocation = true\n',
    '[modules]\nteleport = true\n',
  ]) expect(() => parsePermissions(bad)).toThrow()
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
  const permissions = parsePermissions('[apply.consents]\nprivacy_policy = true\nterms = true\narbitration = true\n')
  expect(permissions.apply.agreements).toBe('accept')
  expect(permissions.apply.consents).toEqual({ ...SAFE_APPLY.consents, arbitration: true })
})

test('any other legacy privacy_policy and terms combination is dropped without changing agreements', () => {
  for (const [text, agreements] of [
    ['[apply.consents]\nprivacy_policy = true\n', 'ask'],
    ['[apply.consents]\nterms = true\n', 'ask'],
    ['[apply.consents]\nprivacy_policy = true\nterms = false\n', 'ask'],
    ['[apply.consents]\nprivacy_policy = false\nterms = false\n', 'ask'],
    ['[apply.consents]\nprivacy_policy = "yes"\nterms = 1\n', 'ask'],
    ['[apply]\nagreements = "ask"\n[apply.consents]\nprivacy_policy = true\nterms = true\n', 'ask'],
    ['[apply]\nagreements = "accept"\n[apply.consents]\nprivacy_policy = false\nterms = false\n', 'accept'],
  ] as const) {
    const permissions = parsePermissions(text)
    expect(permissions.apply.agreements).toBe(agreements)
    expect(permissions.apply.consents).toEqual(SAFE_APPLY.consents)
  }
})

test('an unknown consent key beside the legacy ones still fails', () => {
  expect(() => parsePermissions('[apply.consents]\nprivacy_policy = true\nterms = true\nsell_my_data = true\n')).toThrow(ZodError)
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

test('email_codes defaults to ask', () => {
  expect(ApplyManifest.parse({}).email_codes).toBe('ask')
  expect(parsePermissions('[apply]\n').apply.email_codes).toBe('ask')
})

test('email_codes = "auto_from_mail" round-trips through serializePermissions with its comment', () => {
  const permissions = parsePermissions('[apply]\nemail_codes = "auto_from_mail"\n')
  expect(permissions.apply.email_codes).toBe('auto_from_mail')
  const text = serializePermissions(permissions)
  expect(text).toContain('email_codes = "auto_from_mail"  # ask | auto_from_mail\n')
  expect(parsePermissions(text).apply.email_codes).toBe('auto_from_mail')
})

test('email_codes rejects an unknown value', () => {
  for (const bad of ['always', 'sms', '', true]) expect(() => ApplyManifest.parse({ email_codes: bad })).toThrow()
  expect(() => parsePermissions('[apply]\nemail_codes = "auto"\n')).toThrow()
})

test('agreements defaults to ask, accepts accept, rejects anything else, and round-trips with its comment', () => {
  expect(parsePermissions('[apply]\n').apply.agreements).toBe('ask')
  const permissions = parsePermissions('[apply]\nagreements = "accept"\n')
  expect(permissions.apply.agreements).toBe('accept')
  const text = serializePermissions(permissions)
  expect(text).toMatch(/^agreements = "accept" {2}# accept \| ask \(accept: the agent accepts the standard application agreements: privacy policy, data processing and terms boxes\)/m)
  expect(parsePermissions(text).apply.agreements).toBe('accept')
  expect(() => parsePermissions('[apply]\nagreements = "always"\n')).toThrow()
})

test('the template documents agreements = "ask" with its options', () => {
  const text = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(text).toMatch(/^agreements = "ask" +# accept \| ask/m)
})

test('the template documents email_codes = "ask" with its options', () => {
  const text = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(text).toMatch(/^email_codes = "ask" +# ask \| auto_from_mail$/m)
})

test('auto_apply_interview_signals defaults to false, parses true and keeps its comment through serializePermissions', () => {
  expect(parsePermissions('').track.auto_apply_interview_signals).toBe(false)
  const permissions = parsePermissions('[track]\nauto_apply_interview_signals = true\n')
  expect(permissions.track.auto_apply_interview_signals).toBe(true)
  const text = serializePermissions(permissions)
  expect(text).toMatch(/^auto_apply_interview_signals = true {2}# record matched interview/m)
  expect(parsePermissions(text).track.auto_apply_interview_signals).toBe(true)
  expect(() => parsePermissions('[track]\nauto_apply_interview_signals = "yes"\n')).toThrow()
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(template).toMatch(/^auto_apply_interview_signals = false +# record matched interview/m)
})

const REMOVED_TRACK_KEYS = [...['url', 'token'].map((part) => `sync_${part}`), `auto_sync_${'minutes'}`]

test('the removed Apps Script keys are not in the declared [track] schema', () => {
  for (const key of REMOVED_TRACK_KEYS) expect(Object.keys(TrackSettings.shape)).not.toContain(key)
  expect(parsePermissions('').track).toEqual({ auto_apply_interview_signals: false })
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
  expect(parsePermissions('').schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only' })
  const set = parsePermissions('[schedule]\nenabled = true\ntime = "21:05"\nmode = "apply"\nhost = "codex"\n').schedule
  expect(set).toEqual({ enabled: true, time: '21:05', mode: 'apply', host: 'codex' })
  for (const bad of [
    'time = "8:00"', 'time = "24:00"', 'time = "08:60"', 'mode = "submit_all"', 'host = "cursor"', 'enabled = "yes"', 'every = 2',
  ]) expect(() => parsePermissions(`[schedule]\n${bad}\n`)).toThrow()
  const text = serializePermissions(parsePermissions('[schedule]\nmode = "apply"\nhost = "gemini"\n'))
  expect(text).toMatch(/^mode = "apply" {2}# find_only \| apply$/m)
  expect(text).toMatch(/^host = "gemini" {2}# claude \| codex \| gemini$/m)
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(template).toMatch(/^enabled = false +# set by jobduck schedule install/m)
  expect(template).toMatch(/^time = "08:00" +# HH:MM, local time$/m)
  expect(template).toMatch(/^mode = "find_only" +# find_only \| apply$/m)
  expect(parsePermissions(template).schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only' })
})

const UNREGISTERED_HOST_MESSAGE = 'Invalid option: expected one of "claude"|"codex"|"gemini"'

test('a [schedule] host that is not a registered id is rejected when permissions.toml is loaded', () => {
  ensureHome()
  writeFileSync(permissionsPath(), '[schedule]\nhost = "cursor"\n')
  const unregisteredHost = { code: 'invalid_value', path: ['schedule', 'host'], message: UNREGISTERED_HOST_MESSAGE }
  for (const load of [loadPermissions, readStoredPermissions]) {
    expect(() => load()).toThrow(ZodError)
    try {
      load()
    } catch (error) {
      expect((error as ZodError).issues).toEqual([expect.objectContaining(unregisteredHost)])
    }
  }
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

const RELEASED_BUILD_SCHEMA = z.object({
  modules: z.object({
    cv: z.boolean().default(false),
    find: z.boolean().default(false),
    track: z.boolean().default(false),
    apply: z.boolean().default(false),
    interview: z.boolean().default(false),
  }).strict().default({ cv: false, find: false, track: false, apply: false, interview: false }),
})

const readByReleasedBuild = (text: string) => RELEASED_BUILD_SCHEMA.parse(parseToml(text))
const modulesTable = (text: string) => /^\[modules\]\n([^[]*)/m.exec(text)?.[1] ?? ''

test('network is a module, off by default in the template and in an empty file', () => {
  expect(MODULES).toContain('network')
  expect(RELEASED_MODULES).toEqual(['cv', 'find', 'track', 'apply', 'interview'])
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(parsePermissions(template).modules.network).toBe(false)
  expect(parsePermissions('').modules.network).toBe(false)
  expect(parsePermissions('[modules]\nnetwork = true\n').modules.network).toBe(true)
})

test('a build released before networking reads the shipped template', () => {
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(modulesTable(template)).not.toMatch(/^network\b/m)
  expect(() => readByReleasedBuild(template)).not.toThrow()
})

test('with network off, a write leaves it out of [modules] and a released build still reads the file', () => {
  ensureHome()
  const stored = readStoredPermissions()
  const written = writePermissions({ ...stored.permissions, modules: { ...stored.permissions.modules, cv: true, network: false } }, stored.revision)
  const text = readFileSync(permissionsPath(), 'utf8')
  expect(modulesTable(text)).not.toMatch(/^network\b/m)
  expect(modulesTable(text)).toMatch(/^cv = true$/m)
  expect(modulesTable(text)).toMatch(/^interview = false$/m)
  expect(readByReleasedBuild(text).modules.cv).toBe(true)
  expect(written.permissions.modules.network).toBe(false)
})

test('serializePermissions drops only unreleased module switches that are off', () => {
  const text = serializePermissions({ modules: { cv: false, find: true, network: false }, network: { daily_send_cap: 10, no_reply_days: 14 } })
  expect(modulesTable(text).trim().split('\n')).toEqual(['cv = false', 'find = true'])
  expect(text).toMatch(/^\[network\]$/m)
  expect(() => readByReleasedBuild(text)).not.toThrow()
})

test('with network on, a write keeps network = true and the [network] table, and reads back as on', () => {
  ensureHome()
  const stored = readStoredPermissions()
  writePermissions({
    ...stored.permissions, modules: { ...stored.permissions.modules, network: true }, network: { daily_send_cap: 5, no_reply_days: 30 },
  }, stored.revision)
  const text = readFileSync(permissionsPath(), 'utf8')
  expect(modulesTable(text)).toMatch(/^network = true$/m)
  expect(text).toMatch(/^\[network\]\ndaily_send_cap = 5\b/m)
  const reread = parsePermissions(text)
  expect(reread.modules.network).toBe(true)
  expect(reread.network).toEqual({ daily_send_cap: 5, no_reply_days: 30, send_mode: 'approve_each' })
  expect(parsePermissions(serializePermissions(reread)).modules.network).toBe(true)
})

test('[network] defaults daily_send_cap to 10 and no_reply_days to 14, in the schema and the template', () => {
  expect([DEFAULT_DAILY_SEND_CAP, MIN_DAILY_SEND_CAP, MAX_DAILY_SEND_CAP]).toEqual([10, 1, 50])
  expect([DEFAULT_NO_REPLY_DAYS, MIN_NO_REPLY_DAYS, MAX_NO_REPLY_DAYS]).toEqual([14, 1, 90])
  expect(parsePermissions('').network).toEqual({ daily_send_cap: 10, no_reply_days: 14, send_mode: 'approve_each' })
  const text = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(text).toMatch(/^\[network\]\ndaily_send_cap = 10 +# .+, 1 to 50\nno_reply_days = 14 +# .+, 1 to 90$/m)
  expect(parsePermissions(text).network).toEqual(NetworkSettings.parse({}))
})

test('[network] accepts the bounds and rejects values outside them or unknown keys', () => {
  expect(parsePermissions('[network]\ndaily_send_cap = 1\nno_reply_days = 90\n').network).toEqual({ daily_send_cap: 1, no_reply_days: 90, send_mode: 'approve_each' })
  expect(parsePermissions('[network]\ndaily_send_cap = 50\nno_reply_days = 1\n').network).toEqual({ daily_send_cap: 50, no_reply_days: 1, send_mode: 'approve_each' })
  for (const bad of [
    'daily_send_cap = 0', 'daily_send_cap = 51', 'daily_send_cap = 2.5', 'daily_send_cap = "10"',
    'no_reply_days = 0', 'no_reply_days = 91', 'no_reply_days = 1.5', 'pace = "slow"',
  ]) expect(() => parsePermissions(`[network]\n${bad}\n`)).toThrow(ZodError)
})

test('[network] round-trips through serializePermissions with its comments', () => {
  const permissions = parsePermissions('[network]\ndaily_send_cap = 5\nno_reply_days = 21\n')
  const text = serializePermissions(permissions)
  expect(text).toMatch(/^daily_send_cap = 5 {2}# most connection requests .+, 1 to 50$/m)
  expect(text).toMatch(/^no_reply_days = 21 {2}# days after a request .+, 1 to 90$/m)
  expect(parsePermissions(text).network).toEqual({ daily_send_cap: 5, no_reply_days: 21, send_mode: 'approve_each' })
})

test('[network] send_mode reads approve_each by default and full_auto only when set to exactly full_auto', () => {
  expect(NETWORK_SEND_MODES).toEqual(['approve_each', 'full_auto'])
  expect(parsePermissions('').network.send_mode).toBe('approve_each')
  expect(parsePermissions('[network]\nsend_mode = "approve_each"\n').network.send_mode).toBe('approve_each')
  expect(parsePermissions('[network]\nsend_mode = "full_auto"\n').network.send_mode).toBe('full_auto')
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'permissions.toml'), 'utf8')
  expect(template).not.toContain('send_mode')
})

test('[network] send_mode missing or unrecognised reads approve_each and the rest of the file still loads', () => {
  for (const sendMode of ['', 'send_mode = "auto"', 'send_mode = "FULL_AUTO"', 'send_mode = true', 'send_mode = "some_future_mode"']) {
    const permissions = parsePermissions(
      `[modules]\nnetwork = true\n[apply]\nautonomy = "confirm_batch"\n[network]\ndaily_send_cap = 7\nno_reply_days = 30\n${sendMode}\n`,
    )
    expect(permissions.network).toEqual({ daily_send_cap: 7, no_reply_days: 30, send_mode: 'approve_each' })
    expect(permissions.modules.network).toBe(true)
    expect(permissions.apply.autonomy).toBe('confirm_batch')
  }
})

test('a write refuses a send_mode this build does not know instead of saving it as approve_each', () => {
  ensureHome()
  const stored = readStoredPermissions()
  const before = readFileSync(permissionsPath(), 'utf8')
  for (const bad of ['auto', 'FULL_AUTO', true, 'some_future_mode']) {
    expect(() => writePermissions({ ...stored.permissions, network: { ...stored.permissions.network, send_mode: bad } }, stored.revision))
      .toThrow(/^permission network\.send_mode: /)
  }
  expect(readFileSync(permissionsPath(), 'utf8')).toBe(before)
})

test('no [apply] autonomy value changes network send_mode', () => {
  ensureHome()
  for (const autonomy of AUTONOMY_MODES) {
    const stored = readStoredPermissions()
    const written = writePermissions({ ...stored.permissions, apply: { ...stored.permissions.apply, autonomy } }, stored.revision)
    expect(written.permissions.apply.autonomy).toBe(autonomy)
    expect(written.permissions.network.send_mode).toBe('approve_each')
    expect(parsePermissions(readFileSync(permissionsPath(), 'utf8')).network.send_mode).toBe('approve_each')
  }
  expect(parsePermissions('[apply]\nautonomy = "auto_after_approvals"\n').network.send_mode).toBe('approve_each')
})

const NETWORK_BEFORE_SEND_MODE = z.object({ daily_send_cap: z.number(), no_reply_days: z.number() }).strict()

test('a write with send_mode approve_each leaves it out of the file, so a build from before send_mode still reads it', () => {
  ensureHome()
  const stored = readStoredPermissions()
  const written = writePermissions({
    ...stored.permissions, network: { ...stored.permissions.network, send_mode: 'approve_each' },
  }, stored.revision)
  const text = readFileSync(permissionsPath(), 'utf8')
  expect(text).toMatch(/^\[network\]$/m)
  expect(text).not.toContain('send_mode')
  expect(() => readByReleasedBuild(text)).not.toThrow()
  expect(() => NETWORK_BEFORE_SEND_MODE.parse((parseToml(text) as { network: unknown }).network)).not.toThrow()
  expect(written.permissions.network.send_mode).toBe('approve_each')
})

test('a write with send_mode full_auto keeps it with its comment, and switching back removes it', () => {
  ensureHome()
  const stored = readStoredPermissions()
  const auto = writePermissions({ ...stored.permissions, network: { ...stored.permissions.network, send_mode: 'full_auto' } }, stored.revision)
  const text = readFileSync(permissionsPath(), 'utf8')
  expect(text).toMatch(/^send_mode = "full_auto" {2}# approve_each \| full_auto .+$/m)
  expect(auto.permissions.network.send_mode).toBe('full_auto')
  const back = writePermissions({ ...auto.permissions, network: { ...auto.permissions.network, send_mode: 'approve_each' } }, auto.revision)
  expect(readFileSync(permissionsPath(), 'utf8')).not.toContain('send_mode')
  expect(back.permissions.network.send_mode).toBe('approve_each')
})
