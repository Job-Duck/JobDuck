import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'smol-toml'
import { z } from 'zod'
import { NO_NETWORK_ACCOUNTS, type Sandbox, sandbox } from './helpers'
import {
  AGENT_WORKFLOWS, AUTONOMY_MODES, ApplyManifest, DEFAULT_DAILY_SEND_CAP, DEFAULT_NO_REPLY_DAYS, MAX_DAILY_SEND_CAP, MAX_NO_REPLY_DAYS,
  MIN_DAILY_SEND_CAP, MIN_NO_REPLY_DAYS, MODULES, NETWORK_SEND_MODES, NetworkSettings, Settings, RELEASED_MODULES, DEFAULT_REAPPLY_AFTER_DAYS, describeFallback,
  isModuleEnabled, loadSettings, parseSettings, readSettings, readStoredSettings, sectionOrderFor, serializeSettings,
  TrackSettings, writeSettings, DOCUMENTS_DIR, UPLOAD_FOLDERS, UPLOAD_KINDS,
} from '../src/engine/settings/settings'
import {
  CV_SECTIONS, type CvSection, currentMode, DEFAULT_CV_SECTION_ORDER, DEFAULT_JOB_SITE_HOSTS, normalizeJobSiteHost, SETTINGS_MODE_IDS, SETTINGS_MODES, withMode,
} from '../src/engine/settings/modes'
import { Profile } from '../src/engine/profile/profile'
import { DEFAULT_SKILL_YEARS_MODE } from '../src/engine/profile/profile-skill-schema'
import { ensureHome, settingsPath } from '../src/engine/common/paths'
import { effectiveSchedule } from '../src/engine/schedule/settings'
import {
  ACCOUNT_CHANNELS, ACCOUNT_PAGES, accountsStatus, checkAccount, normalizeAccount, PAGE_ACCOUNTS, requireAccount,
} from '../src/engine/settings/accounts'

const DEFAULT_CV: Settings['cv'] = {
  page_limit: 2, section_order_mode: 'agent', section_order: ['summary', 'experience', 'education', 'skills', 'projects'], order_rules: [],
  augment_experience: true, augment_skills: true,
}

const DEFAULT_APPLY: Settings['apply'] = {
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
  skill_years: 'since_first_use',
  marker: true,
  interview_accommodations: 'No',
  knows_employee: 'No',
  answers: {},
}

let box: Sandbox
beforeEach(() => { box = sandbox() })
afterEach(() => box.cleanup())

test('ensureHome creates a private home with the settings template', () => {
  const { created } = ensureHome()
  expect(created).toEqual([box.home, settingsPath()])
  expect(statSync(box.home).mode & 0o777).toBe(0o700)
  expect(ensureHome().created).toEqual([])
})

test('ensureHome keeps existing files', () => {
  ensureHome()
  writeFileSync(settingsPath(), '[modules]\ntrack = true\n')
  ensureHome()
  expect(readFileSync(settingsPath(), 'utf8')).toBe('[modules]\ntrack = true\n')
})

test('settings template parses with every module off and the Full Auto defaults', () => {
  ensureHome()
  const settings = loadSettings()
  for (const name of MODULES) expect(settings.modules[name]).toBe(false)
  expect(settings.apply).toEqual(DEFAULT_APPLY)
  expect(settings.track).toEqual({ auto_apply_interview_signals: true, mail_account: '' })
  expect(settings.cv).toEqual(DEFAULT_CV)
  expect(settings.schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only', sort_mail: false })
  expect(settings.network).toEqual({ daily_send_cap: DEFAULT_DAILY_SEND_CAP, no_reply_days: DEFAULT_NO_REPLY_DAYS, send_mode: 'approve_each', ...NO_NETWORK_ACCOUNTS })
})

test('an empty settings file gets the same Full Auto defaults', () => {
  expect(parseSettings('').apply).toEqual(DEFAULT_APPLY)
  expect(parseSettings('[apply]\n').apply).toEqual(DEFAULT_APPLY)
})

test('isModuleEnabled reflects edits', () => {
  ensureHome()
  const text = readFileSync(settingsPath(), 'utf8').replace('track = false', 'track = true')
  writeFileSync(settingsPath(), text)
  expect(isModuleEnabled('track')).toBe(true)
  expect(isModuleEnabled('apply')).toBe(false)
})

test('apply manifest accepts the final schema', () => {
  const ok = parseSettings([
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
    const read = readSettings(`[apply]\nreapply_after_days = ${days}\n`)
    expect(read.warnings).toEqual([])
    expect(read.settings.apply.reapply_after_days).toBe(days)
  }
})

test('[apply] skill_years defaults to since_first_use and takes overall', () => {
  expect(readSettings('').settings.apply.skill_years).toBe(DEFAULT_SKILL_YEARS_MODE)
  expect(DEFAULT_SKILL_YEARS_MODE).toBe('since_first_use')
  const overall = readSettings('[apply]\nskill_years = "overall"\n')
  expect(overall.warnings).toEqual([])
  expect(overall.settings.apply.skill_years).toBe('overall')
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
    ['[apply]\nskill_years = "max"\n', 'apply.skill_years'],
    ['[apply]\nmarker = "yes"\n', 'apply.marker'],
    ['[apply.consents]\narbitration = "yes"\n', 'apply.consents.arbitration'],
    ['[apply.answers]\nrelocation = true\n', 'apply.answers.relocation'],
  ] as const) {
    expect(() => Settings.parse(parse(bad))).toThrow()
    const read = readSettings(bad)
    expect(read.warnings.map((warning) => warning.key)).toEqual([key])
    expect(read.settings.apply).toEqual(DEFAULT_APPLY)
  }
  for (const unknown of [
    '[apply]\nunknown_key = 1\n', '[apply.self_id]\nethnicity = "decline"\n', '[apply.consents]\nsell_my_data = true\n', '[modules]\nteleport = true\n',
  ]) {
    expect(() => Settings.parse(parse(unknown))).toThrow()
    expect(readSettings(unknown).warnings).toEqual([])
  }
})

test('a home with no autonomy key reads auto and keeps a confirm_each set in its file', () => {
  expect(parseSettings('[apply]\n').apply.autonomy).toBe('auto')
  expect(parseSettings('[apply]\n').apply.free_text).toBe('auto_from_profile')
  expect(parseSettings('[apply]\nautonomy = "confirm_each"\n').apply.autonomy).toBe('confirm_each')
})

test('self_id defaults every field to decline', () => {
  expect(ApplyManifest.parse({}).self_id).toEqual({ gender: 'decline', race: 'decline', veteran_status: 'decline', disability_status: 'decline' })
})

test('self_id keeps answered and declined fields apart and round-trips with comments', () => {
  const settings = parseSettings([
    '[apply]', 'eeo = "from_profile"',
    '[apply.self_id]', 'gender = "female"', 'race = "two_or_more_races"', 'veteran_status = "not_veteran"',
  ].join('\n'))
  expect(settings.apply.self_id).toEqual({ gender: 'female', race: 'two_or_more_races', veteran_status: 'not_veteran', disability_status: 'decline' })
  const text = serializeSettings(settings)
  expect(text).toContain('[apply.self_id]')
  expect(text).toContain('gender = "female"  # decline | male | female')
  expect(text).toContain('race = "two_or_more_races"  # decline | american_indian_or_alaskan_native | asian')
  expect(text).toContain('disability_status = "decline"  # decline | yes | no')
  expect(parseSettings(text).apply.self_id).toEqual(settings.apply.self_id)
})

test('a gender stored by an earlier version still reads, so an existing file stays valid', () => {
  expect(parseSettings('[apply.self_id]\ngender = "non_binary"\n').apply.self_id.gender).toBe('non_binary')
})

test('agreements is the one setting for the privacy policy and terms boxes, so [apply.consents] has no key for them', () => {
  const consents = parseSettings('').apply.consents
  expect(Object.keys(consents).sort()).toEqual(['arbitration', 'background_check', 'e_signature', 'marketing_opt_in'])
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(template).not.toMatch(/^(privacy_policy|terms) =/m)
})

test('a file whose legacy privacy_policy and terms consents are both true and has no agreements reads as agreements = "accept"', () => {
  const settings = parseSettings('[apply.consents]\nprivacy_policy = true\nterms = true\narbitration = false\n')
  expect(settings.apply.agreements).toBe('accept')
  expect(settings.apply.consents).toEqual({ ...DEFAULT_APPLY.consents, arbitration: false })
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
    const settings = parseSettings(text)
    expect(settings.apply.agreements).toBe(agreements)
    expect(settings.apply.consents).toEqual(DEFAULT_APPLY.consents)
  }
})

test('an unknown consent key beside the legacy ones is ignored while the legacy ones still map to agreements', () => {
  const read = readSettings('[apply.consents]\nprivacy_policy = true\nterms = true\nsell_my_data = true\n')
  expect(read.warnings).toEqual([])
  expect(read.settings.apply.agreements).toBe('accept')
  expect(read.settings.apply.consents).not.toHaveProperty('sell_my_data')
})

test('the next write of a file with legacy consents omits them and keeps the mapped agreements', () => {
  ensureHome()
  writeFileSync(settingsPath(), '[apply.consents]\nprivacy_policy = true\nterms = true\nbackground_check = true\n')
  const stored = readStoredSettings()
  writeSettings(stored.settings, stored.revision)
  const text = readFileSync(settingsPath(), 'utf8')
  expect(text).not.toMatch(/^(privacy_policy|terms) =/m)
  expect(text).toMatch(/^agreements = "accept"/m)
  expect(text).toMatch(/^background_check = true/m)
  expect(loadSettings().apply.agreements).toBe('accept')
})

test('the template and the schema agree on every self_id answer and default', () => {
  const template = parseSettings(readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8'))
  expect(template.apply.self_id).toEqual(ApplyManifest.parse({}).self_id)
})

test('a home with no salary_mode reads match_scaled and keeps a mode set in its file', () => {
  expect(ApplyManifest.parse({}).salary_mode).toBe('match_scaled')
  expect(parseSettings('[apply]\n').apply.salary_mode).toBe('match_scaled')
  for (const mode of ['leave_blank', 'fixed', 'match_scaled'] as const) {
    expect(parseSettings(`[apply]\nsalary_mode = "${mode}"\n`).apply.salary_mode).toBe(mode)
  }
  const template = parseSettings(readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8'))
  expect(template.apply.salary_mode).toBe('match_scaled')
  expect(serializeSettings(template)).toContain('salary_mode = "match_scaled"')
})

test('a file with the removed posting_range_upper reads as match_scaled', () => {
  expect(parseSettings('[apply]\nsalary_mode = "posting_range_upper"\n').apply.salary_mode).toBe('match_scaled')
  expect(() => ApplyManifest.parse({ salary_mode: 'posting_range_upper' })).toThrow()
})

test('an old salary_floor still loads, is ignored, and the next write drops it and writes match_scaled', () => {
  ensureHome()
  writeFileSync(settingsPath(), '[apply]\nsalary_mode = "posting_range_upper"\nsalary_floor = 150000\nsalary_fixed_total = 200000\n')
  const stored = readStoredSettings()
  expect(stored.settings.apply).not.toHaveProperty('salary_floor')
  expect(stored.settings.apply.salary_fixed_total).toBe(200000)
  writeSettings(stored.settings, stored.revision)
  const text = readFileSync(settingsPath(), 'utf8')
  expect(text).not.toMatch(/salary_floor|posting_range_upper/)
  expect(text).toMatch(/^salary_mode = "match_scaled"/m)
})

test('the template has no posting_range_upper or salary_floor', () => {
  const text = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(text).not.toMatch(/salary_floor|posting_range_upper/)
})

describe('settings modes', () => {
  test('a new home starts as Full Auto, from the schema and from the template', () => {
    expect(currentMode(Settings.parse({}))).toBe('full_auto')
    expect(currentMode(parseSettings(readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')))).toBe('full_auto')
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
      const settings = Settings.parse(withMode(Settings.parse({}), id))
      expect(currentMode(settings)).toBe(id)
    }
  })

  test('a preset leaves settings outside the mode alone', () => {
    const base = parseSettings('[modules]\napply = true\n[apply]\nskip_companies = ["Acme"]\nmarker = false\n[cv]\npage_limit = 1\n')
    const handsOn = withMode(base, 'hands_on')
    expect(handsOn.modules.apply).toBe(true)
    expect(handsOn.apply.skip_companies).toEqual(['Acme'])
    expect(handsOn.apply.marker).toBe(false)
    expect(handsOn.cv.page_limit).toBe(1)
    expect(base.apply.max_per_run).toBe(50)
  })

  test('upload order does not change the mode', () => {
    expect(currentMode(parseSettings('[apply]\nuploads = ["cover_letter", "cv"]\n'))).toBe('full_auto')
  })

  test('one setting off every preset reads as custom', () => {
    expect(currentMode(parseSettings('[apply]\nmax_per_run = 30\n'))).toBe('custom')
    expect(currentMode(withMode(parseSettings('[track]\nauto_apply_interview_signals = false\n'), 'balanced'))).toBe('balanced')
    expect(currentMode(parseSettings('[track]\nauto_apply_interview_signals = false\n'))).toBe('custom')
    expect(currentMode({})).toBe('custom')
    expect(currentMode(null)).toBe('custom')
  })
})

test('email_codes defaults to auto_from_mail, as in Full Auto', () => {
  expect(ApplyManifest.parse({}).email_codes).toBe('auto_from_mail')
  expect(parseSettings('[apply]\n').apply.email_codes).toBe('auto_from_mail')
})

test('email_codes = "ask" round-trips through serializeSettings with its comment', () => {
  const settings = parseSettings('[apply]\nemail_codes = "ask"\n')
  expect(settings.apply.email_codes).toBe('ask')
  const text = serializeSettings(settings)
  expect(text).toContain('email_codes = "ask"  # ask | auto_from_mail\n')
  expect(parseSettings(text).apply.email_codes).toBe('ask')
})

test('email_codes rejects an unknown value', () => {
  for (const bad of ['always', 'sms', '', true]) expect(() => ApplyManifest.parse({ email_codes: bad })).toThrow()
  expect(parseSettings('[apply]\nemail_codes = "auto"\n').apply.email_codes).toBe('auto_from_mail')
})

test('agreements defaults to accept, accepts ask, rejects anything else, and round-trips with its comment', () => {
  expect(parseSettings('[apply]\n').apply.agreements).toBe('accept')
  const settings = parseSettings('[apply]\nagreements = "ask"\n')
  expect(settings.apply.agreements).toBe('ask')
  const text = serializeSettings(settings)
  expect(text).toMatch(/^agreements = "ask" {2}# accept \| ask \(accept: the agent accepts the standard application agreements: privacy policy, data processing and terms boxes\)/m)
  expect(parseSettings(text).apply.agreements).toBe('ask')
  expect(() => ApplyManifest.parse({ agreements: 'always' })).toThrow()
  expect(readSettings('[apply]\nagreements = "always"\n').warnings).toEqual([{ key: 'apply.agreements', value: 'always', default: 'accept' }])
})

test('the template documents agreements = "accept" with its options', () => {
  const text = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(text).toMatch(/^agreements = "accept" +# accept \| ask/m)
})

test('the template documents email_codes = "auto_from_mail" with its options', () => {
  const text = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(text).toMatch(/^email_codes = "auto_from_mail" +# ask \| auto_from_mail$/m)
})

test('auto_apply_interview_signals defaults to true, parses false and keeps its comment through serializeSettings', () => {
  expect(parseSettings('').track.auto_apply_interview_signals).toBe(true)
  const settings = parseSettings('[track]\nauto_apply_interview_signals = false\n')
  expect(settings.track.auto_apply_interview_signals).toBe(false)
  const text = serializeSettings(settings)
  expect(text).toMatch(/^auto_apply_interview_signals = false {2}# record matched interview/m)
  expect(parseSettings(text).track.auto_apply_interview_signals).toBe(false)
  expect(() => TrackSettings.parse({ auto_apply_interview_signals: 'yes' })).toThrow()
  expect(parseSettings('[track]\nauto_apply_interview_signals = "yes"\n').track.auto_apply_interview_signals).toBe(true)
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(template).toMatch(/^auto_apply_interview_signals = true +# record matched interview/m)
})

const REMOVED_TRACK_KEYS = [...['url', 'token'].map((part) => `sync_${part}`), `auto_sync_${'minutes'}`]

test('the removed Apps Script keys are not in the declared [track] schema', () => {
  for (const key of REMOVED_TRACK_KEYS) expect(Object.keys(TrackSettings.shape)).not.toContain(key)
  expect(parseSettings('').track).toEqual({ auto_apply_interview_signals: true, mail_account: '' })
})

test('a file still holding old keys under [track] parses, and an unknown [track] key survives a write round-trip', () => {
  ensureHome()
  const oldKeys = REMOVED_TRACK_KEYS.map((key, index) => `${key} = ${index === REMOVED_TRACK_KEYS.length - 1 ? '15' : '"x"'}`)
  writeFileSync(settingsPath(), ['[track]', ...oldKeys, 'auto_apply_interview_signals = false', 'custom_note = "kept"', ''].join('\n'))
  const stored = readStoredSettings()
  expect(stored.settings.track).toMatchObject({ auto_apply_interview_signals: false, custom_note: 'kept' })
  const input = { ...stored.settings, track: { ...stored.settings.track, auto_apply_interview_signals: true } }
  const written = writeSettings(input, stored.revision)
  expect(written.settings.track).toMatchObject({ auto_apply_interview_signals: true, custom_note: 'kept' })
  expect(readFileSync(settingsPath(), 'utf8')).toMatch(/^custom_note = "kept"$/m)
  expect(readStoredSettings().settings.track).toMatchObject({ custom_note: 'kept' })
})

test('[schedule] defaults to off at 08:00 in find_only with no host, and checks time, mode and host', () => {
  expect(parseSettings('').schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only', sort_mail: false })
  const set = parseSettings('[schedule]\nenabled = true\ntime = "21:05"\nmode = "apply"\nhost = "codex"\n').schedule
  expect(set).toEqual({ enabled: true, time: '21:05', mode: 'apply', sort_mail: false, host: 'codex' })
  for (const bad of [
    'time = "8:00"', 'time = "24:00"', 'time = "08:60"', 'mode = "submit_all"', 'host = "cursor"', 'enabled = "yes"', 'every = 2',
    'sort_mail = "yes"',
  ]) {
    expect(() => Settings.parse(parse(`[schedule]\n${bad}\n`))).toThrow()
    expect(parseSettings(`[schedule]\n${bad}\n`).schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only', sort_mail: false })
  }
  const text = serializeSettings(parseSettings('[schedule]\nmode = "apply"\nhost = "gemini"\n'))
  expect(text).toMatch(/^mode = "apply" {2}# find_only \| apply$/m)
  expect(text).toMatch(/^host = "gemini" {2}# claude \| codex \| gemini$/m)
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(template).toMatch(/^enabled = false +# set by jobduck schedule install/m)
  expect(template).toMatch(/^time = "08:00" +# HH:MM, local time$/m)
  expect(template).toMatch(/^mode = "find_only" +# find_only \| apply$/m)
  expect(parseSettings(template).schedule).toEqual({ enabled: false, time: '08:00', mode: 'find_only', sort_mail: false })
})

const UNREGISTERED_HOST_MESSAGE = 'Invalid option: expected one of "claude"|"codex"|"gemini"'

test('[schedule] sort_mail defaults to false, round-trips through the writer and reaches effectiveSchedule', () => {
  ensureHome()
  const stored = readStoredSettings()
  expect(stored.settings.schedule.sort_mail).toBe(false)
  const input = { ...stored.settings, schedule: { ...stored.settings.schedule, sort_mail: true, host: 'claude' as const } }
  writeSettings(input, stored.revision)
  expect(readFileSync(settingsPath(), 'utf8')).toMatch(/^sort_mail = true +# true: the daily scheduled run also sorts job mail/m)
  const reread = readStoredSettings().settings.schedule
  expect(reread.sort_mail).toBe(true)
  expect(effectiveSchedule(reread, box.workspace, box.home, box.userHome)).toMatchObject({ sort_mail: true, host: 'claude', host_set: true })
  expect(effectiveSchedule(parseSettings('').schedule, box.workspace, box.home, box.userHome).sort_mail).toBe(false)
})

test('a [schedule] host that is not a registered id reads as unset with a warning when settings.toml is loaded', () => {
  ensureHome()
  writeFileSync(settingsPath(), '[schedule]\nhost = "cursor"\n')
  expect(loadSettings().schedule).not.toHaveProperty('host')
  expect(readStoredSettings().warnings).toEqual([{ key: 'schedule.host', value: 'cursor', default: undefined }])
})

test('a [schedule] host that is not a registered id is rejected when settings are written, leaving the file as it was', () => {
  ensureHome()
  const before = readFileSync(settingsPath(), 'utf8')
  const stored = readStoredSettings()
  const input = { ...stored.settings, schedule: { ...stored.settings.schedule, host: 'cursor' } }
  expect(() => writeSettings(input, stored.revision)).toThrow(`setting schedule.host: ${UNREGISTERED_HOST_MESSAGE}`)
  expect(readFileSync(settingsPath(), 'utf8')).toBe(before)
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
  const defaults = parseSettings('').apply
  expect(defaults.interview_accommodations).toBe('No')
  expect(defaults.knows_employee).toBe('No')
  const settings = parseSettings('[apply]\ninterview_accommodations = "Yes, a quiet room"\nknows_employee = "Yes, a friend in sales"\n')
  expect(settings.apply.interview_accommodations).toBe('Yes, a quiet room')
  expect(settings.apply.knows_employee).toBe('Yes, a friend in sales')
  const text = serializeSettings(settings)
  expect(text).toContain('interview_accommodations = "Yes, a quiet room"  # answer to "Do you need accommodations for interviews?"\n')
  expect(text).toContain('knows_employee = "Yes, a friend in sales"  # answer to "Do you know or are you related to anyone who works here?"\n')
  expect(parseSettings(text).apply).toEqual(settings.apply)
  for (const id of SETTINGS_MODE_IDS) {
    expect(SETTINGS_MODES[id].apply).not.toHaveProperty('interview_accommodations')
    expect(SETTINGS_MODES[id].apply).not.toHaveProperty('knows_employee')
    expect(currentMode(withMode(settings, id))).toBe(id)
  }
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(template).toMatch(/^interview_accommodations = "No" +# answer to "Do you need accommodations for interviews\?"$/m)
  expect(template).toMatch(/^knows_employee = "No" +# answer to "Do you know or are you related to anyone who works here\?"$/m)
})

describe('a value this binary does not accept', () => {
  const NEWER_FILE = '[modules]\ntrack = true\n[apply]\nsalary_mode = "future_mode"\nmax_per_run = 7\n'

  test('falls back to that key\'s default, keeps the rest of the file and returns a warning naming key, value and default', () => {
    const read = readSettings(NEWER_FILE)
    expect(read.settings.apply.salary_mode).toBe('match_scaled')
    expect(read.settings.apply.max_per_run).toBe(7)
    expect(read.settings.modules.track).toBe(true)
    expect(read.warnings).toEqual([{ key: 'apply.salary_mode', value: 'future_mode', default: 'match_scaled' }])
    expect(describeFallback(read.warnings[0]!)).toBe(
      'apply.salary_mode = "future_mode" is not a value this version accepts; using the default "match_scaled"',
    )
    expect(parseSettings(NEWER_FILE).apply.salary_mode).toBe('match_scaled')
  })

  test('a wrong type, a bad list item and a nested value each fall back on their own', () => {
    const read = readSettings([
      '[apply]', 'marker = "yes"', 'uploads = ["cv", "selfie"]', 'skip_companies = ["Acme"]',
      '[apply.self_id]', 'race = "martian"', 'gender = "female"',
      '[schedule]', 'host = "cursor"', 'time = "21:05"',
    ].join('\n'))
    expect(read.settings.apply.marker).toBe(true)
    expect(read.settings.apply.uploads).toEqual(['cv', 'cover_letter'])
    expect(read.settings.apply.skip_companies).toEqual(['Acme'])
    expect(read.settings.apply.self_id).toMatchObject({ race: 'decline', gender: 'female' })
    expect(read.settings.schedule).toEqual({ enabled: false, time: '21:05', mode: 'find_only', sort_mail: false })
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
    const read = readSettings('[mail]\nlabel = "x"\n[apply]\nnew_setting = 1\n[apply.consents]\nsell_my_data = true\n')
    expect(read.warnings).toEqual([])
    expect(read.settings.apply).not.toHaveProperty('new_setting')
    expect(read.settings.apply.consents).toEqual(DEFAULT_APPLY.consents)
  })

  test('only a file that is not valid TOML still fails', () => {
    expect(() => readSettings('[apply\nsalary_mode = ')).toThrow()
  })

  test('loading from disk and the stored read carry the fallback, and saving keeps the raw value the reader did not understand', () => {
    ensureHome()
    writeFileSync(settingsPath(), `${NEWER_FILE}new_setting = "kept"\n`)
    expect(loadSettings().apply.salary_mode).toBe('match_scaled')
    const stored = readStoredSettings()
    expect(stored.warnings).toEqual([{ key: 'apply.salary_mode', value: 'future_mode', default: 'match_scaled' }])
    const written = writeSettings({ ...stored.settings, apply: { ...stored.settings.apply, max_per_run: 9 } }, stored.revision)
    const text = readFileSync(settingsPath(), 'utf8')
    expect(text).toMatch(/^salary_mode = "future_mode"/m)
    expect(text).toMatch(/^new_setting = "kept"$/m)
    expect(text).toMatch(/^max_per_run = 9/m)
    expect(written.settings.apply.salary_mode).toBe('match_scaled')
    expect(written.warnings).toEqual(stored.warnings)
  })

  test('a caller that sets the key it fell back on writes its own value', () => {
    ensureHome()
    writeFileSync(settingsPath(), NEWER_FILE)
    const stored = readStoredSettings()
    writeSettings({ ...stored.settings, apply: { ...stored.settings.apply, salary_mode: 'fixed' } }, stored.revision)
    expect(readFileSync(settingsPath(), 'utf8')).toMatch(/^salary_mode = "fixed"/m)
    expect(readStoredSettings().warnings).toEqual([])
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
    expect(parseSettings('').cv).toEqual(DEFAULT_CV)
    expect(DEFAULT_CV_SECTION_ORDER).toEqual([...CV_SECTIONS])
  })

  test('augment_experience and augment_skills are booleans on by default; a value that is not one reads as true with a warning', () => {
    expect(parseSettings('[cv]\naugment_experience = false\naugment_skills = false\n').cv)
      .toMatchObject({ augment_experience: false, augment_skills: false })
    const read = readSettings('[cv]\naugment_experience = "no"\naugment_skills = 0\npage_limit = 1\n')
    expect(read.settings.cv).toMatchObject({ augment_experience: true, augment_skills: true, page_limit: 1 })
    expect(read.warnings).toEqual([
      { key: 'cv.augment_experience', value: 'no', default: true },
      { key: 'cv.augment_skills', value: 0, default: true },
    ])
  })

  test('the template documents every [cv] key and reads as the defaults', () => {
    const text = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
    expect(parseSettings(text).cv).toEqual(DEFAULT_CV)
    expect(text).toMatch(/^section_order_mode = "agent" +# agent \| rules/m)
    expect(text).toMatch(/^# \[\[cv\.order_rules\]\]$/m)
  })

  test('rules mode reads rules and page_limit', () => {
    const read = readSettings(rulesFile)
    expect(read.warnings).toEqual([])
    expect(read.settings.cv.order_rules).toEqual([
      { title_keywords: ['Scientist', 'research'], order: EDUCATION_FIRST },
      { title_keywords: ['scientist', 'engineer'], order: SKILLS_FIRST },
    ])
    expect(read.settings.cv.page_limit).toBe(1)
  })

  test('sectionOrderFor returns the first matching rule, case-insensitive, else the default, and null in agent mode', () => {
    const cv = parseSettings(rulesFile).cv
    expect(sectionOrderFor(cv, 'Research Scientist')).toEqual(EDUCATION_FIRST)
    expect(sectionOrderFor(cv, 'SENIOR SCIENTIST')).toEqual(EDUCATION_FIRST)
    expect(sectionOrderFor(cv, 'Software Engineer')).toEqual(SKILLS_FIRST)
    expect(sectionOrderFor(cv, 'Product Manager')).toEqual(DEFAULT_CV.section_order)
    expect(sectionOrderFor(cv, '')).toEqual(DEFAULT_CV.section_order)
    expect(sectionOrderFor({ ...cv, section_order_mode: 'agent' }, 'Research Scientist')).toBeNull()
  })

  test('the returned order is a copy, so changing it leaves the settings alone', () => {
    const cv = parseSettings(rulesFile).cv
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
    const read = readSettings(text)
    expect(read.warnings.map((warning) => warning.key)).toEqual([key])
    expect(read.warnings[0]!.default).toEqual(fallback)
    expect(describeFallback(read.warnings[0]!)).toContain(key)
  })

  test('the writer keeps an unknown mode and a malformed rule it fell back from', () => {
    ensureHome()
    const malformed = '[cv]\nsection_order_mode = "magic"\nnext_version_key = "kept"\n\n[[cv.order_rules]]\ntitle_keywords = []\norder = ["skills"]\n'
    writeFileSync(settingsPath(), malformed)
    const stored = readStoredSettings()
    writeSettings({ ...stored.settings, cv: { ...stored.settings.cv, page_limit: 3 } }, stored.revision)
    const raw = parse(readFileSync(settingsPath(), 'utf8')) as { cv: Record<string, unknown> }
    expect(raw.cv).toMatchObject({
      page_limit: 3, section_order_mode: 'magic', next_version_key: 'kept', order_rules: [{ title_keywords: [], order: ['skills'] }],
    })
  })

  test('rules written from the dashboard round-trip as [[cv.order_rules]] tables', () => {
    ensureHome()
    const stored = readStoredSettings()
    const cv = { ...stored.settings.cv, section_order_mode: 'rules', order_rules: [{ title_keywords: ['scientist'], order: EDUCATION_FIRST }] }
    const written = writeSettings({ ...stored.settings, cv }, stored.revision)
    expect(written.warnings).toEqual([])
    expect(written.settings.cv).toMatchObject(cv)
    const text = readFileSync(settingsPath(), 'utf8')
    expect(text).toMatch(/\n\n\[\[cv\.order_rules\]\]\n/)
    expect(text).toMatch(/^section_order_mode = "rules" +# agent \| rules/m)
  })

  test('the writer refuses a malformed rule sent by the dashboard', () => {
    ensureHome()
    const stored = readStoredSettings()
    const cv = { ...stored.settings.cv, order_rules: [{ title_keywords: [], order: EDUCATION_FIRST }] }
    expect(() => writeSettings({ ...stored.settings, cv }, stored.revision)).toThrow()
  })
})

describe('[find] job sites', () => {
  const DEFAULTS = ['boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com']

  test('a file that never set the list reads the three default job boards', () => {
    expect(DEFAULT_JOB_SITE_HOSTS).toEqual(DEFAULTS)
    expect(readSettings('').settings.find.job_sites).toEqual(DEFAULTS)
    expect(readSettings('[find]\n').settings.find.job_sites).toEqual(DEFAULTS)
  })

  test('a saved list is kept as it is, an empty one and an unknown host included', () => {
    expect(readSettings('[find]\njob_sites = ["jobs.lever.co"]\n').settings.find.job_sites).toEqual(['jobs.lever.co'])
    expect(readSettings('[find]\njob_sites = []\n').settings.find.job_sites).toEqual([])
    expect(readSettings('[find]\njob_sites = ["jobs.example.com", "jobs.lever.co"]\n').settings.find.job_sites)
      .toEqual(['jobs.example.com', 'jobs.lever.co'])
  })

  test('a list that is not all text reads as the defaults with a warning, and a save keeps the stored value', () => {
    ensureHome()
    writeFileSync(settingsPath(), '[find]\njob_sites = "greenhouse"\n')
    const stored = readStoredSettings()
    expect(stored.settings.find.job_sites).toEqual(DEFAULTS)
    expect(stored.warnings.map((warning) => warning.key)).toEqual(['find.job_sites'])
    writeSettings({ ...stored.settings, apply: { ...stored.settings.apply, max_per_run: 9 } }, stored.revision)
    expect(readFileSync(settingsPath(), 'utf8')).toMatch(/^job_sites = "greenhouse"/m)
  })

  test('turning one board off saves the rest, and a later read never adds it back', () => {
    ensureHome()
    const stored = readStoredSettings()
    const kept = DEFAULTS.filter((host) => host !== 'jobs.lever.co')
    writeSettings({ ...stored.settings, find: { job_sites: kept } }, stored.revision)
    expect(parse(readFileSync(settingsPath(), 'utf8')).find).toEqual({ job_sites: kept })
    expect(loadSettings().find.job_sites).toEqual(kept)
  })

  test('a host or URL normalizes to a bare lowercase host', () => {
    expect(normalizeJobSiteHost('https://wellfound.com/jobs')).toBe('wellfound.com')
    expect(normalizeJobSiteHost('www.ycombinator.com/jobs')).toBe('ycombinator.com')
    expect(normalizeJobSiteHost('HTTP://WWW.Example.com:8080/search?q=1')).toBe('example.com')
    expect(normalizeJobSiteHost('  Jobs.Lever.co  ')).toBe('jobs.lever.co')
    expect(normalizeJobSiteHost('boards.greenhouse.io')).toBe('boards.greenhouse.io')
  })

  test('anything that names no public host normalizes to null', () => {
    for (const input of ['', '   ', 'wellfound', 'jobs example.com', 'ftp://example.com', 'mailto:me@example.com', 'https://', 'http://localhost:3000', '192.168.0.1', '-bad.example.com', 'user@example.com']) {
      expect(normalizeJobSiteHost(input)).toBeNull()
    }
  })

  test('a hand-edited list is normalized like the dashboard and loses duplicates', () => {
    const text = '[find]\njob_sites = ["https://www.Wellfound.com/jobs", "wellfound.com", "JOBS.LEVER.CO"]\n'
    expect(readSettings(text).settings.find.job_sites).toEqual(['wellfound.com', 'jobs.lever.co'])
  })

  test('a list holding an invalid host reads as the defaults with a warning, and a save refuses it', () => {
    const read = readSettings('[find]\njob_sites = ["jobs.lever.co", "not a host"]\n')
    expect(read.settings.find.job_sites).toEqual(DEFAULTS)
    expect(read.warnings.map((warning) => warning.key)).toEqual(['find.job_sites'])
    expect(() => Settings.parse({ find: { job_sites: ['not a host'] } })).toThrow(/not a job board host/)
  })

  test('the template ships the three defaults', () => {
    const template = parse(readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')) as { find: unknown }
    expect(template.find).toEqual({ job_sites: DEFAULTS })
  })
})

describe('[agent] Agent', () => {
  const blank = Object.fromEntries(AGENT_WORKFLOWS.map((workflow) => [workflow, { model: '', effort: '' }])) as Settings['agent']

  test('a blank file and the template read a blank model and effort for every workflow', () => {
    expect(parseSettings('').agent).toEqual(blank)
    expect(parseSettings(readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')).agent).toEqual(blank)
  })

  test('a model and effort the agent offers round-trip through the writer and the lenient read', () => {
    ensureHome()
    const stored = readStoredSettings()
    const input = { ...stored.settings, schedule: { ...stored.settings.schedule, host: 'claude' }, agent: { augment: { model: 'fable', effort: 'high' } } }
    writeSettings(input, stored.revision)
    const text = readFileSync(settingsPath(), 'utf8')
    expect(text).toMatch(/^\[agent\.augment\]$/m)
    expect(text).toMatch(/^model = "fable" +# the model for augment runs/m)
    const read = readSettings(text)
    expect(read.warnings).toEqual([])
    expect(read.settings.agent).toEqual({ augment: { model: 'fable', effort: 'high' } })
  })

  test('an unknown model or effort reads as blank with a warning, never failing the file', () => {
    const read = readSettings('[agent.augment]\nmodel = "gpt-5"\neffort = "turbo"\n[cv]\npage_limit = 1\n')
    expect(read.settings.agent).toEqual(blank)
    expect(read.settings.cv.page_limit).toBe(1)
    expect(read.warnings).toEqual([
      { key: 'agent.augment.model', value: 'gpt-5', default: '' },
      { key: 'agent.augment.effort', value: 'turbo', default: '' },
    ])
  })

  test("a model or effort the [schedule] host agent does not offer is refused on save", () => {
    ensureHome()
    const stored = readStoredSettings()
    const codex = { ...stored.settings.schedule, host: 'codex' }
    expect(() => writeSettings({ ...stored.settings, schedule: codex, agent: { augment: { model: 'fable', effort: '' } } }, stored.revision))
      .toThrow('codex does not offer model "fable"')
    expect(() => writeSettings({ ...stored.settings, agent: { augment: { model: 'opus', effort: 'turbo' } } }, stored.revision))
      .toThrow('does not offer effort "turbo"')
  })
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

const readByReleasedBuild = (text: string) => RELEASED_BUILD_SCHEMA.parse(parse(text))
const modulesTable = (text: string) => /^\[modules\]\n([^[]*)/m.exec(text)?.[1] ?? ''

test('network is a module, off by default in the template and in an empty file', () => {
  expect(MODULES).toContain('network')
  expect(RELEASED_MODULES).toEqual(['cv', 'find', 'track', 'apply', 'interview'])
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(parseSettings(template).modules.network).toBe(false)
  expect(parseSettings('').modules.network).toBe(false)
  expect(parseSettings('[modules]\nnetwork = true\n').modules.network).toBe(true)
})

test('a build released before networking reads the shipped template', () => {
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(modulesTable(template)).not.toMatch(/^network\b/m)
  expect(() => readByReleasedBuild(template)).not.toThrow()
})

test('with network off, a write leaves it out of [modules] and a released build still reads the file', () => {
  ensureHome()
  const stored = readStoredSettings()
  const written = writeSettings({ ...stored.settings, modules: { ...stored.settings.modules, cv: true, network: false } }, stored.revision)
  const text = readFileSync(settingsPath(), 'utf8')
  expect(modulesTable(text)).not.toMatch(/^network\b/m)
  expect(modulesTable(text)).toMatch(/^cv = true$/m)
  expect(modulesTable(text)).toMatch(/^interview = false$/m)
  expect(readByReleasedBuild(text).modules.cv).toBe(true)
  expect(written.settings.modules.network).toBe(false)
})

test('serializeSettings drops only unreleased module switches that are off', () => {
  const text = serializeSettings({ modules: { cv: false, find: true, network: false }, network: { daily_send_cap: 10, no_reply_days: 14 } })
  expect(modulesTable(text).trim().split('\n')).toEqual(['cv = false', 'find = true'])
  expect(text).toMatch(/^\[network\]$/m)
  expect(() => readByReleasedBuild(text)).not.toThrow()
})

test('with network on, a write keeps network = true and the [network] table, and reads back as on', () => {
  ensureHome()
  const stored = readStoredSettings()
  writeSettings({
    ...stored.settings, modules: { ...stored.settings.modules, network: true }, network: { daily_send_cap: 5, no_reply_days: 30 },
  }, stored.revision)
  const text = readFileSync(settingsPath(), 'utf8')
  expect(modulesTable(text)).toMatch(/^network = true$/m)
  expect(text).toMatch(/^\[network\]\ndaily_send_cap = 5\b/m)
  const reread = parseSettings(text)
  expect(reread.modules.network).toBe(true)
  expect(reread.network).toEqual({ daily_send_cap: 5, no_reply_days: 30, send_mode: 'approve_each', ...NO_NETWORK_ACCOUNTS })
  expect(parseSettings(serializeSettings(reread)).modules.network).toBe(true)
})

test('[network] defaults daily_send_cap to 10 and no_reply_days to 14, in the schema and the template', () => {
  expect([DEFAULT_DAILY_SEND_CAP, MIN_DAILY_SEND_CAP, MAX_DAILY_SEND_CAP]).toEqual([10, 1, 50])
  expect([DEFAULT_NO_REPLY_DAYS, MIN_NO_REPLY_DAYS, MAX_NO_REPLY_DAYS]).toEqual([14, 1, 90])
  expect(parseSettings('').network).toEqual({ daily_send_cap: 10, no_reply_days: 14, send_mode: 'approve_each', ...NO_NETWORK_ACCOUNTS })
  const text = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(text).toMatch(/^\[network\]\ndaily_send_cap = 10 +# .+, 1 to 50\nno_reply_days = 14 +# .+, 1 to 90$/m)
  expect(parseSettings(text).network).toEqual(NetworkSettings.parse({}))
})

test('[network] accepts the bounds; a value outside them or of the wrong type reads as its default with a warning, an unknown key is ignored', () => {
  expect(parseSettings('[network]\ndaily_send_cap = 1\nno_reply_days = 90\n').network).toEqual({ daily_send_cap: 1, no_reply_days: 90, send_mode: 'approve_each', ...NO_NETWORK_ACCOUNTS })
  expect(parseSettings('[network]\ndaily_send_cap = 50\nno_reply_days = 1\n').network).toEqual({ daily_send_cap: 50, no_reply_days: 1, send_mode: 'approve_each', ...NO_NETWORK_ACCOUNTS })
  for (const [bad, key, fallback] of [
    ['daily_send_cap = 0', 'network.daily_send_cap', 10], ['daily_send_cap = 51', 'network.daily_send_cap', 10],
    ['daily_send_cap = 2.5', 'network.daily_send_cap', 10], ['daily_send_cap = "10"', 'network.daily_send_cap', 10],
    ['no_reply_days = 0', 'network.no_reply_days', 14], ['no_reply_days = 91', 'network.no_reply_days', 14],
    ['no_reply_days = 1.5', 'network.no_reply_days', 14],
  ] as const) {
    const read = readSettings(`[network]\n${bad}\n`)
    expect(read.warnings).toEqual([{ key, value: (parse(`${bad}\n`) as Record<string, unknown>)[key.split('.')[1]!], default: fallback }])
  }
  expect(readSettings('[network]\npace = "slow"\n').warnings).toEqual([])
})

test('a write refuses a [network] value outside the bounds', () => {
  ensureHome()
  const stored = readStoredSettings()
  for (const network of [{ daily_send_cap: 0 }, { daily_send_cap: 51 }, { no_reply_days: 91 }, { no_reply_days: 1.5 }]) {
    expect(() => writeSettings({ ...stored.settings, network: { ...stored.settings.network, ...network } }, stored.revision))
      .toThrow(/^setting network\./)
  }
})

test('[network] round-trips through serializeSettings with its comments', () => {
  const settings = parseSettings('[network]\ndaily_send_cap = 5\nno_reply_days = 21\n')
  const text = serializeSettings(settings)
  expect(text).toMatch(/^daily_send_cap = 5 {2}# most connection requests .+, 1 to 50$/m)
  expect(text).toMatch(/^no_reply_days = 21 {2}# days after a request .+, 1 to 90$/m)
  expect(parseSettings(text).network).toEqual({ daily_send_cap: 5, no_reply_days: 21, send_mode: 'approve_each', ...NO_NETWORK_ACCOUNTS })
})

test('[network] send_mode reads approve_each by default and full_auto only when set to exactly full_auto', () => {
  expect(NETWORK_SEND_MODES).toEqual(['approve_each', 'full_auto'])
  expect(parseSettings('').network.send_mode).toBe('approve_each')
  expect(parseSettings('[network]\nsend_mode = "approve_each"\n').network.send_mode).toBe('approve_each')
  expect(parseSettings('[network]\nsend_mode = "full_auto"\n').network.send_mode).toBe('full_auto')
  const template = readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  expect(template).not.toContain('send_mode')
})

test('[network] send_mode missing or unrecognised reads approve_each and the rest of the file still loads', () => {
  for (const sendMode of ['', 'send_mode = "auto"', 'send_mode = "FULL_AUTO"', 'send_mode = true', 'send_mode = "some_future_mode"']) {
    const settings = parseSettings(
      `[modules]\nnetwork = true\n[apply]\nautonomy = "confirm_batch"\n[network]\ndaily_send_cap = 7\nno_reply_days = 30\n${sendMode}\n`,
    )
    expect(settings.network).toEqual({ daily_send_cap: 7, no_reply_days: 30, send_mode: 'approve_each', ...NO_NETWORK_ACCOUNTS })
    expect(settings.modules.network).toBe(true)
    expect(settings.apply.autonomy).toBe('confirm_batch')
  }
})

test('a write refuses a send_mode this build does not know instead of saving it as approve_each', () => {
  ensureHome()
  const stored = readStoredSettings()
  const before = readFileSync(settingsPath(), 'utf8')
  for (const bad of ['auto', 'FULL_AUTO', true, 'some_future_mode']) {
    expect(() => writeSettings({ ...stored.settings, network: { ...stored.settings.network, send_mode: bad } }, stored.revision))
      .toThrow(/^setting network\.send_mode: /)
  }
  expect(readFileSync(settingsPath(), 'utf8')).toBe(before)
})

test('no [apply] autonomy value changes network send_mode', () => {
  ensureHome()
  for (const autonomy of AUTONOMY_MODES) {
    const stored = readStoredSettings()
    const written = writeSettings({ ...stored.settings, apply: { ...stored.settings.apply, autonomy } }, stored.revision)
    expect(written.settings.apply.autonomy).toBe(autonomy)
    expect(written.settings.network.send_mode).toBe('approve_each')
    expect(parseSettings(readFileSync(settingsPath(), 'utf8')).network.send_mode).toBe('approve_each')
  }
  expect(parseSettings('[apply]\nautonomy = "auto_after_approvals"\n').network.send_mode).toBe('approve_each')
})

const NETWORK_BEFORE_SEND_MODE = z.object({ daily_send_cap: z.number(), no_reply_days: z.number() }).strict()

test('a write with send_mode approve_each leaves it out of the file, so a build from before send_mode still reads it', () => {
  ensureHome()
  const stored = readStoredSettings()
  const written = writeSettings({
    ...stored.settings, network: { ...stored.settings.network, send_mode: 'approve_each' },
  }, stored.revision)
  const text = readFileSync(settingsPath(), 'utf8')
  expect(text).toMatch(/^\[network\]$/m)
  expect(text).not.toContain('send_mode')
  expect(() => readByReleasedBuild(text)).not.toThrow()
  expect(() => NETWORK_BEFORE_SEND_MODE.parse((parse(text) as { network: unknown }).network)).not.toThrow()
  expect(written.settings.network.send_mode).toBe('approve_each')
})

test('a write with send_mode full_auto keeps it with its comment, and switching back removes it', () => {
  ensureHome()
  const stored = readStoredSettings()
  const auto = writeSettings({ ...stored.settings, network: { ...stored.settings.network, send_mode: 'full_auto' } }, stored.revision)
  const text = readFileSync(settingsPath(), 'utf8')
  expect(text).toMatch(/^send_mode = "full_auto" {2}# approve_each \| full_auto .+$/m)
  expect(auto.settings.network.send_mode).toBe('full_auto')
  const back = writeSettings({ ...auto.settings, network: { ...auto.settings.network, send_mode: 'approve_each' } }, auto.revision)
  expect(readFileSync(settingsPath(), 'utf8')).not.toContain('send_mode')
  expect(back.settings.network.send_mode).toBe('approve_each')
})

describe('page accounts', () => {
  const TEMPLATE = () => readFileSync(join(import.meta.dir, '..', 'templates', 'settings.toml'), 'utf8')
  const settings = (track: Record<string, string>, network: Record<string, string> = {}) =>
    parseSettings(serializeSettings({ track, network: { daily_send_cap: 10, no_reply_days: 14, ...network } }))

  test('each page names its channels and the setting each reads', () => {
    expect(ACCOUNT_PAGES).toEqual(['applications', 'network'])
    expect(ACCOUNT_CHANNELS).toEqual(['mail', 'linkedin', 'x'])
    expect(PAGE_ACCOUNTS).toEqual({
      applications: { mail: { table: 'track', key: 'mail_account' } },
      network: {
        mail: { table: 'network', key: 'mail_account' },
        linkedin: { table: 'network', key: 'linkedin_account' },
        x: { table: 'network', key: 'x_account' },
      },
    })
  })

  test('[track] mail_account and the [network] accounts are blank in the template and in an empty file', () => {
    const template = parseSettings(TEMPLATE())
    expect(template.track.mail_account).toBe('')
    expect(template.network).toMatchObject(NO_NETWORK_ACCOUNTS)
    expect(parseSettings('').track.mail_account).toBe('')
    expect(parseSettings('').network).toMatchObject(NO_NETWORK_ACCOUNTS)
    expect(TEMPLATE()).toMatch(/^mail_account = "" +# the mail account Sort Mail/m)
    for (const key of ['mail_account', 'linkedin_account', 'x_account']) expect(TEMPLATE()).toMatch(new RegExp(`^# ${key} = ""`, 'm'))
    expect(accountsStatus(template)).toEqual({
      applications: { mail: { setting: '[track] mail_account', set: false } },
      network: {
        mail: { setting: '[network] mail_account', set: false },
        linkedin: { setting: '[network] linkedin_account', set: false },
        x: { setting: '[network] x_account', set: false },
      },
    })
  })

  test('the accounts are written through the revision-checked writer and read back; blank network accounts stay out of the file', () => {
    ensureHome()
    const stored = readStoredSettings()
    expect(() => writeSettings({ ...stored.settings, track: { ...stored.settings.track, mail_account: 'you@example.com' } }, 'stale'))
      .toThrow()
    const written = writeSettings({
      ...stored.settings,
      track: { ...stored.settings.track, mail_account: 'you@example.com' },
      network: { ...stored.settings.network, linkedin_account: 'https://www.linkedin.com/in/your-name' },
    }, stored.revision)
    expect(written.settings.track.mail_account).toBe('you@example.com')
    expect(written.settings.network).toMatchObject({ mail_account: '', linkedin_account: 'https://www.linkedin.com/in/your-name', x_account: '' })
    const text = readFileSync(settingsPath(), 'utf8')
    expect(text).toMatch(/^linkedin_account = "https:\/\/www\.linkedin\.com\/in\/your-name" {2}# your LinkedIn profile URL/m)
    expect(text).not.toMatch(/^(x_account|mail_account = "")/m)
    expect(accountsStatus(written.settings).network.linkedin.set).toBe(true)
  })

  test('a write refuses an account that is not one of its channel, and a file holding one reads it as not set', () => {
    ensureHome()
    const stored = readStoredSettings()
    expect(() => writeSettings({ ...stored.settings, network: { ...stored.settings.network, x_account: 'not a handle!' } }, stored.revision))
      .toThrow(/network\.x_account/)
    expect(() => writeSettings({ ...stored.settings, track: { ...stored.settings.track, mail_account: 'you-at-example' } }, stored.revision))
      .toThrow(/track\.mail_account/)
    const read = readSettings('[network]\nlinkedin_account = "https://example.com/your-name"\n')
    expect(read.settings.network.linkedin_account).toBe('')
    expect(read.warnings.map((warning) => warning.key)).toEqual(['network.linkedin_account'])
  })

  test('mail matches after trimming and lowercasing, and only on its own page', () => {
    const both = settings({ mail_account: 'You@Example.com' }, { mail_account: 'you.network@example.com' })
    expect(checkAccount(both, 'applications', 'mail', '  YOU@example.COM ')).toEqual({ status: 'match', expected: 'you@example.com', setting: '[track] mail_account' })
    expect(checkAccount(both, 'applications', 'mail', 'you.network@example.com').status).toBe('mismatch')
    expect(checkAccount(both, 'network', 'mail', 'You.Network@example.com')).toEqual({ status: 'match', expected: 'you.network@example.com', setting: '[network] mail_account' })
    expect(checkAccount(both, 'applications', 'mail', 'you+jobs@example.com').status).toBe('mismatch')
  })

  test('linkedin matches on the /in/ slug whatever the scheme, www, country subdomain, query or trailing slash', () => {
    const set = settings({}, { linkedin_account: 'https://www.linkedin.com/in/Your-Name/' })
    for (const observed of [
      'https://www.linkedin.com/in/your-name', 'http://linkedin.com/in/YOUR-NAME/', 'linkedin.com/in/your-name',
      'https://uk.linkedin.com/in/your-name?trk=public_profile', 'www.linkedin.com/in/your-name/?originalSubdomain=de',
    ]) {
      expect(checkAccount(set, 'network', 'linkedin', observed)).toEqual({ status: 'match', expected: '/in/your-name', setting: '[network] linkedin_account' })
    }
    for (const observed of ['https://www.linkedin.com/in/someone-else', 'https://example.com/in/your-name', 'your-name', 'https://www.linkedin.com/company/acme']) {
      expect(checkAccount(set, 'network', 'linkedin', observed).status).toBe('mismatch')
    }
  })

  test('x matches on the handle, with or without @, from x.com or twitter.com URLs', () => {
    const set = settings({}, { x_account: '@Your_Handle' })
    for (const observed of ['@your_handle', 'YOUR_HANDLE', 'https://x.com/your_handle', 'twitter.com/Your_Handle/', 'https://www.twitter.com/your_handle?s=20']) {
      expect(checkAccount(set, 'network', 'x', observed)).toEqual({ status: 'match', expected: '@your_handle', setting: '[network] x_account' })
    }
    for (const observed of ['@someone_else', 'https://example.com/your_handle', 'https://x.com/your_handle/status/1']) {
      expect(checkAccount(set, 'network', 'x', observed).status).toBe('mismatch')
    }
    expect(normalizeAccount('x', 'https://x.com/your_handle')).toBe('@your_handle')
  })

  test('an empty or unparsable observed account is a mismatch; a blank setting is not_set; a channel off the page is an error', () => {
    const set = settings({ mail_account: 'you@example.com' })
    for (const observed of ['', '   ', null, undefined, 'not an address']) {
      expect(checkAccount(set, 'applications', 'mail', observed).status).toBe('mismatch')
    }
    for (const channel of ACCOUNT_CHANNELS) {
      expect(checkAccount(set, 'network', channel, 'you@example.com')).toMatchObject({ status: 'not_set', expected: null })
    }
    expect(() => checkAccount(set, 'applications', 'linkedin', 'https://www.linkedin.com/in/your-name'))
      .toThrow('the applications page has no linkedin account; its channels are mail')
  })

  test('gmail.com addresses that differ only in dots are one account, and the setting keeps its dots', () => {
    const dotted = settings({ mail_account: 'Your.Name@Gmail.com' })
    for (const observed of ['yourname@gmail.com', 'your.name@gmail.com', 'Y.our.Na.me@GMAIL.com']) {
      expect(checkAccount(dotted, 'applications', 'mail', observed)).toEqual({ status: 'match', expected: 'your.name@gmail.com', setting: '[track] mail_account' })
      expect(requireAccount(dotted, 'applications', 'mail', observed)).toBe('your.name@gmail.com')
    }
    const plain = settings({}, { mail_account: 'yourname@gmail.com' })
    expect(checkAccount(plain, 'network', 'mail', 'Your.Name@gmail.com')).toMatchObject({ status: 'match', expected: 'yourname@gmail.com' })
  })

  test('dots stay significant outside gmail.com, and other gmail.com differences are a mismatch', () => {
    const statusOf = (account: string, observed: string) =>
      checkAccount(settings({ mail_account: account }), 'applications', 'mail', observed).status
    expect(statusOf('your.name@example.com', 'yourname@example.com')).toBe('mismatch')
    expect(statusOf('yourname@example.com', 'your.name@example.com')).toBe('mismatch')
    expect(statusOf('your.name@mail.gmail.com', 'yourname@mail.gmail.com')).toBe('mismatch')
    expect(statusOf('your.name@gmail.com', 'yourname@example.com')).toBe('mismatch')
    expect(statusOf('your.name@gmail.com', 'your.names@gmail.com')).toBe('mismatch')
    expect(statusOf('your.name@gmail.com', 'yourname+jobs@gmail.com')).toBe('mismatch')
    expect(statusOf('your.name@gmail.com', '')).toBe('mismatch')
  })

  test('requireAccount returns the normalized account on a match and otherwise says what is wrong', () => {
    const set = settings({ mail_account: 'you@example.com' })
    expect(requireAccount(set, 'applications', 'mail', 'You@Example.com')).toBe('you@example.com')
    expect(() => requireAccount(set, 'applications', 'mail', 'other@example.com'))
      .toThrow('the mail account does not match [track] mail_account: expected you@example.com, observed "other@example.com"; nothing was recorded')
    expect(() => requireAccount(set, 'applications', 'mail', undefined)).toThrow('expected you@example.com, observed no account')
    expect(() => requireAccount(set, 'network', 'x', '@your_handle'))
      .toThrow('no x account is set for the network page ([network] x_account): the user sets it in the dashboard Settings, Networking tab; nothing was recorded')
  })
})

test('every upload kind has exactly one workspace folder, and the kinds without their own go under documents/', () => {
  expect(Object.keys(UPLOAD_FOLDERS).sort()).toEqual([...UPLOAD_KINDS].sort())
  expect(new Set(Object.values(UPLOAD_FOLDERS)).size).toBe(UPLOAD_KINDS.length)
  expect(UPLOAD_FOLDERS.cv).toBe('cv')
  expect(UPLOAD_FOLDERS.cover_letter).toBe('cover-letters')
  expect(UPLOAD_FOLDERS.transcript).toBe(`${DOCUMENTS_DIR}/transcript`)
  expect(UPLOAD_FOLDERS.portfolio).toBe(`${DOCUMENTS_DIR}/portfolio`)
})
