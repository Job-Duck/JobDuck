import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runDoctor } from '../src/cli/commands/doctor'
import { runInit } from '../src/cli/commands/init'
import { CHANNEL_BINARIES } from '../src/engine/common/binary'
import { TEMPLATES } from '../src/engine/common/assets'
import {
  HOME_DIR, LEGACY_SETTINGS_FILE, PACKAGE_VERSION, SETTINGS_FILE, ensureHome, findHome, legacySettingsPath, settingsPath,
} from '../src/engine/common/paths'
import { parseSettings, readStoredSettings } from '../src/engine/settings/settings'
import { TOOL_NAMES } from '../src/mcp/tools'
import { handleApi } from '../src/dashboard/api'
import { type Json, type Sandbox, migratedDb, sandbox } from './helpers'

let box: Sandbox
let lines: string[]
const out = (line: string) => { lines.push(line) }

beforeEach(() => {
  box = sandbox()
  lines = []
})
afterEach(() => box.cleanup())

const CUSTOM = TEMPLATES[SETTINGS_FILE]!.replace(/^cv = false$/m, 'cv = true')

function homeWith(files: { legacy?: string; current?: string }): string {
  mkdirSync(box.home, { recursive: true })
  if (files.legacy !== undefined) writeFileSync(join(box.home, LEGACY_SETTINGS_FILE), files.legacy)
  if (files.current !== undefined) writeFileSync(join(box.home, SETTINGS_FILE), files.current)
  return box.home
}

describe('a home holding only the legacy settings file', () => {
  test('is read correctly and afterwards holds settings.toml with the same content', () => {
    const home = homeWith({ legacy: CUSTOM })
    expect(readStoredSettings(settingsPath(home)).settings.modules.cv).toBe(true)
    expect(readFileSync(join(home, SETTINGS_FILE), 'utf8')).toBe(CUSTOM)
    expect(existsSync(join(home, LEGACY_SETTINGS_FILE))).toBe(false)
  })

  test('ensureHome renames it instead of writing a blank template', () => {
    const home = homeWith({ legacy: CUSTOM })
    expect(ensureHome(home).created).toEqual([])
    expect(readFileSync(join(home, SETTINGS_FILE), 'utf8')).toBe(CUSTOM)
    expect(existsSync(legacySettingsPath(home))).toBe(false)
  })

  test('still marks the folder as a home', () => {
    const holder = join(box.root, 'search')
    mkdirSync(join(holder, HOME_DIR), { recursive: true })
    writeFileSync(join(holder, HOME_DIR, LEGACY_SETTINGS_FILE), CUSTOM)
    expect(findHome(holder, box.userHome)).toBe(join(holder, HOME_DIR))
  })

  test('init plans the rename and leaves the content in place', async () => {
    homeWith({ legacy: CUSTOM })
    expect(await runInit({ workspace: box.workspace, userHome: box.userHome, pathEnv: '', isTTY: false, out, hosts: ['codex'], dryRun: true })).toBe(0)
    expect(lines.some((line) => line.includes(`rename `) && line.includes(`${LEGACY_SETTINGS_FILE} to ${SETTINGS_FILE}`))).toBe(true)
    expect(lines.some((line) => line.includes('from templates'))).toBe(false)
  })
})

interface DoctorCheck { name: string; ok: boolean; warn?: boolean; detail: string }

function doctorChecks(pathEnv = '', binaryVersion?: (path: string) => string | undefined): DoctorCheck[] {
  lines = []
  runDoctor({ workspace: box.workspace, userHome: box.userHome, pathEnv, json: true, out, binaryVersion, binary: { name: 'jobduck', kind: 'stable', suffix: null } })
  return (JSON.parse(lines.join('\n')) as { checks: DoctorCheck[] }).checks
}

describe('with both files present', () => {
  test('settings.toml wins, the legacy file stays, and doctor warns to check and delete it', () => {
    const home = homeWith({ legacy: CUSTOM, current: TEMPLATES[SETTINGS_FILE]! })
    expect(readStoredSettings(settingsPath(home)).settings.modules.cv).toBe(false)
    expect(readFileSync(join(home, LEGACY_SETTINGS_FILE), 'utf8')).toBe(CUSTOM)

    const legacy = doctorChecks().find((check) => check.name === LEGACY_SETTINGS_FILE)!
    expect(legacy.ok).toBe(true)
    expect(legacy.warn).toBe(true)
    expect(legacy.detail).toContain(`${SETTINGS_FILE} wins`)
    expect(legacy.detail).toContain(`then delete ${LEGACY_SETTINGS_FILE}`)
    expect(existsSync(join(home, LEGACY_SETTINGS_FILE))).toBe(true)
  })

  test('doctor shows no legacy warning once only settings.toml is left', () => {
    homeWith({ legacy: CUSTOM })
    expect(doctorChecks().some((check) => check.name === LEGACY_SETTINGS_FILE)).toBe(false)
  })
})

describe('doctor and the other channel binaries', () => {
  function binDir(names: string[]): string {
    const bin = join(box.root, 'bin')
    mkdirSync(bin, { recursive: true })
    for (const name of names) writeFileSync(join(bin, name), '', { mode: 0o755 })
    return bin
  }

  test('names each older channel binary on PATH with its upgrade command, never the running one or a newer one', () => {
    homeWith({ current: TEMPLATES[SETTINGS_FILE]! })
    const bin = binDir(['jobduck', 'jobduck-rc', 'jobduck-dev', 'jobduck-local'])
    const versions: Record<string, string> = { jobduck: '0.0.1', 'jobduck-rc': '0.0.2-rc.1', 'jobduck-dev': '999.0.0-dev.1', 'jobduck-local': 'not a version' }
    const check = doctorChecks(bin, (path) => versions[path.slice(bin.length + 1)])
      .find((candidate) => candidate.name === 'other binaries')!
    expect(check.ok).toBe(true)
    expect(check.warn).toBe(true)
    expect(check.detail).toContain(`older than ${PACKAGE_VERSION}`)
    expect(check.detail).toContain(`read only ${LEGACY_SETTINGS_FILE}`)
    expect(check.detail).toContain(`jobduck-rc 0.0.2-rc.1 at ${join(bin, 'jobduck-rc')}: run jobduck-rc upgrade`)
    expect(check.detail).not.toContain('jobduck-dev')
    expect(check.detail).not.toContain('jobduck-local')
    expect(check.detail).not.toContain('jobduck 0.0.1')
  })

  test('says nothing when no other channel binary is older', () => {
    homeWith({ current: TEMPLATES[SETTINGS_FILE]! })
    const bin = binDir(['jobduck-rc'])
    expect(doctorChecks(bin, () => PACKAGE_VERSION).some((check) => check.name === 'other binaries')).toBe(false)
  })

  test('covers the stable, rc, dev and local names', () => {
    expect([...CHANNEL_BINARIES].sort()).toEqual(['jobduck', 'jobduck-dev', 'jobduck-local', 'jobduck-rc'])
  })
})

test('init in a fresh workspace writes settings.toml, no legacy file, and the agent tool is get_settings', async () => {
  expect(await runInit({ workspace: box.workspace, userHome: box.userHome, pathEnv: '', isTTY: false, out, hosts: ['codex'], yes: true })).toBe(0)
  expect(readFileSync(join(box.home, SETTINGS_FILE), 'utf8')).toBe(TEMPLATES[SETTINGS_FILE]!)
  expect(existsSync(join(box.home, LEGACY_SETTINGS_FILE))).toBe(false)
  expect(TOOL_NAMES).toContain('get_settings')
  expect(readFileSync(join(box.home, 'skills', 'jobduck-setup', 'SKILL.md'), 'utf8')).toContain('get_settings')
})

const ENFORCING_TEST = 'tests/settings-file.test.ts'
const RETIRED_NAMES = [LEGACY_SETTINGS_FILE, `get_${'permissions'}`, `/api/${'permissions'}`, `src/engine/${'permissions'}`]
const LEGACY_FIXTURE = 'tests/fixtures/agents-0.1.md'

/** Where a retired name may still appear: applied migrations, the legacy constant, and a byte-exact copy of an older binary's output. */
function allowed(file: string, line: string): boolean {
  if (file.startsWith('src/engine/db/migrations/') || file === LEGACY_FIXTURE || file === ENFORCING_TEST) return true
  return file === 'src/engine/common/paths.ts' && line.includes('LEGACY_SETTINGS_FILE =')
}

test('no tracked file names the retired settings names outside migrations and the legacy constant', () => {
  const root = join(import.meta.dir, '..')
  const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
  const hits = files.filter((file) => existsSync(join(root, file))).flatMap((file) => {
    const text = readFileSync(join(root, file), 'latin1')
    if (!RETIRED_NAMES.some((name) => text.includes(name))) return []
    return text.split('\n').flatMap((line, index) =>
      RETIRED_NAMES.some((name) => line.includes(name)) && !allowed(file, line) ? [`${file}:${index + 1}`] : [])
  })
  expect(hits).toEqual([])
})

describe('the settings file is named settings in the data', () => {
  const RETIRED = `${'permissions'}`

  test('readStoredSettings returns it as settings', () => {
    const stored = readStoredSettings(settingsPath(homeWith({ current: CUSTOM })))
    expect(stored.settings.modules.cv).toBe(true)
    expect(stored).not.toHaveProperty(RETIRED)
  })

  test('GET and PUT /api/settings carry { settings, revision }, refuse the old body, and save an existing file with the same values', () => {
    const home = homeWith({ current: CUSTOM })
    const db = migratedDb(home)
    const call = (method: string, path: string, body?: unknown) =>
      handleApi({ db, home }, { method, path, query: new URLSearchParams(), body }) as { status: number; body: Json }
    try {
      const view = call('GET', '/api/settings').body
      expect(view.settings.modules.cv).toBe(true)
      expect(view).not.toHaveProperty(RETIRED)
      expect(call('PUT', '/api/settings', { [RETIRED]: view.settings, revision: view.revision }).status).toBe(400)
      expect(readFileSync(settingsPath(home), 'utf8')).toBe(CUSTOM)

      const saved = call('PUT', '/api/settings', { settings: view.settings, revision: view.revision })
      expect(saved.status).toBe(200)
      expect(saved.body.settings).toEqual(view.settings)
      expect(parseSettings(readFileSync(settingsPath(home), 'utf8'))).toEqual(parseSettings(CUSTOM))
    } finally {
      db.close()
    }
  })
})

/** Identifiers that once named the whole settings file; a real permission inside the file may still say permission. */
const RETIRED_IDENTIFIERS: { name: string; pattern: RegExp }[] = [
  { name: 'a .permissions property', pattern: new RegExp(`\\.${'permissions'}\\b(?!\\.toml)`) },
  { name: 'a permissions key or shorthand', pattern: new RegExp(`[{,]\\s*${'permissions'}\\s*[,}:]|^\\s*${'permissions'}\\s*[:,]`) },
  { name: "the 'permissions' store", pattern: new RegExp(`['"]${'permissions'}['"]`) },
  { name: 'a permissions variable', pattern: new RegExp(`\\b(?:const|let|var)\\s+(?:\\[[^\\]]*)?\\b${'permissions'}\\b`) },
  { name: 'a permissions hook, query or store constant', pattern: new RegExp(`\\b(?:use${'Permissions'}|${'permissions'}Query|${'PERMISSIONS'}_STORE)\\b`) },
]
const RENAMED_SOURCES = ['src/', 'web/src/', 'scripts/', 'test-sites/evals/']

test('the code no longer names the settings file permissions', () => {
  const root = join(import.meta.dir, '..')
  const files = execFileSync('git', ['ls-files', ...RENAMED_SOURCES], { cwd: root, encoding: 'utf8' }).split('\n')
    .filter((file) => /\.(?:ts|tsx|js)$/.test(file) && !file.startsWith('src/dashboard/public/') && existsSync(join(root, file)))
  const hits = files.flatMap((file) => readFileSync(join(root, file), 'utf8').split('\n').flatMap((line, index) =>
    RETIRED_IDENTIFIERS.filter(({ pattern }) => pattern.test(line)).map(({ name }) => `${file}:${index + 1} ${name}`)))
  expect(hits).toEqual([])
})
