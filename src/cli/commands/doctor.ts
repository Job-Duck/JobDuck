import { existsSync, readFileSync, statSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import { describeFallback, readSettingsFile } from '../../engine/settings/settings'
import { openDb } from '../../engine/db/client'
import { currentVersion, loadMigrations, migrate, pendingMigrations } from '../../engine/db/migrate'
import { type ProfileMigrationReport, importLegacyProfile, profileMigrationReport } from '../../engine/db/profile-migration'
import { answeredProfile, changedFieldKeys } from '../../engine/db/profile-store'
import { userHomeOf } from '../../adapters/common/workspace'
import type { HostContext } from '../../adapters/host-adapter'
import { allAdapters } from '../../adapters/registry'
import {
  HOME_DIR, LEGACY_SETTINGS_FILE, NoHomeError, PACKAGE_VERSION, PRIVATE_DIR_MODE, SETTINGS_FILE, SKILLS_VERSION_FILE, dbPath, discoverHome, ensureHome,
  editedLegacySkillFiles, homeSkillTexts, installedSkillsPath, legacySettingsPath, resolveWorkspace, settingsPath, settingsTextOfCopy, skillNames,
} from '../../engine/common/paths'
import { SKILL_FILE } from '../../engine/common/assets'
import { type BinaryIdentity, CHANNEL_BINARIES, FIRST_SETTINGS_TOML_VERSION, binaryIdentity } from '../../engine/common/binary'
import { compareVersions, parseVersion } from '../../engine/release/version'
import type { Env } from '../../engine/common/deps'
import { errorMessage } from '../../engine/common/errors'
import { workspaceLine } from './init'
import { type ManagedMerge, pendingMerges } from '../../engine/common/managed'

const LEGACY_SKILLS_HINT = 'Job Duck no longer reads them: move your changes into the skill folder of the same name, then delete them'
const INIT_UPDATES_HINT = 'run jobduck init to update the files you did not edit; it keeps edited ones and queues them for your agent to merge'

/** What keeps the installed skills from matching this build: home copies with other text, and edited files waiting for the agent merge. */
function staleSkillDetail(home: string, merges: readonly ManagedMerge[]): string | undefined {
  const queued = new Set(merges.map((merge) => resolve(merge.path)))
  const differing = homeSkillTexts(home).filter((file) => existsSync(file.path) && readFileSync(file.path, 'utf8') !== file.text)
  const notQueued = differing.filter((file) => !queued.has(resolve(file.path))).length
  const legacy = editedLegacySkillFiles(home)
  const parts = [
    ...(notQueued > 0 ? [`${notQueued} home skill file(s) differ from this build; ${INIT_UPDATES_HINT}`] : []),
    ...(merges.length > 0 ? [`${merges.length} edited file(s) wait for your agent to merge this build's changes`] : []),
    ...(legacy.length > 0 ? [`${legacy.length} old flat skill file(s) kept because you edited them: ${legacy.join(', ')}; ${LEGACY_SKILLS_HINT}`] : []),
  ]
  return parts.length > 0 ? parts.join('; ') : undefined
}

export interface Check {
  name: string
  ok: boolean
  warn?: boolean
  detail: string
}

export type BinaryVersionReader = (path: string) => string | undefined

export interface DoctorOptions extends Pick<Env, 'userHome' | 'pathEnv'> {
  json?: boolean
  workspace?: string
  binary?: BinaryIdentity
  binaryVersion?: BinaryVersionReader
  out?: (line: string) => void
}

const ANY_EXECUTE_BITS = 0o111
const PERMISSION_BITS = 0o777
const NON_PRIVATE_DIR_BITS = PERMISSION_BITS & ~PRIVATE_DIR_MODE
const OCTAL_RADIX = 8
const VERSION_PROBE_TIMEOUT_MS = 5000
export const TODO_HEADING = 'For you to do:'

function findOnPath(pathEnv: string, binary: string): string | undefined {
  for (const dir of pathEnv.split(delimiter).filter(Boolean)) {
    for (const name of [binary, `${binary}.exe`]) {
      const candidate = join(dir, name)
      if (!existsSync(candidate)) continue
      const stat = statSync(candidate)
      if (stat.isFile() && (process.platform === 'win32' || (stat.mode & ANY_EXECUTE_BITS) !== 0)) return candidate
    }
  }
  return undefined
}

const readBinaryVersion: BinaryVersionReader = (path) => {
  try {
    const probe = Bun.spawnSync([path, '--version'], { stdout: 'pipe', stderr: 'ignore', timeout: VERSION_PROBE_TIMEOUT_MS })
    return probe.exitCode === 0 ? probe.stdout.toString().trim() : undefined
  } catch {
    return undefined
  }
}

const releaseBase = (version: string): string | undefined => parseVersion(version)?.core.join('.')

/** Only the release base decides, so a prerelease of the first settings.toml version is never older than another prerelease of it. */
export function isOlder(version: string | undefined): version is string {
  const base = version === undefined ? undefined : releaseBase(version)
  return base !== undefined && compareVersions(base, FIRST_SETTINGS_TOML_VERSION) < 0
}

/** Older builds read only the compatibility copy of the settings file, and a change they make there is not kept. */
function olderChannelBinariesCheck(current: string, pathEnv: string, versionOf: BinaryVersionReader): Check | undefined {
  const older = CHANNEL_BINARIES.filter((name) => name !== current).flatMap((name) => {
    const path = findOnPath(pathEnv, name)
    const version = path === undefined ? undefined : versionOf(path)
    return isOlder(version) ? [`${name} ${version} at ${path}: run ${name} upgrade`] : []
  })
  if (older.length === 0) return undefined
  return {
    name: 'other binaries',
    ok: true,
    warn: true,
    detail: `older than ${FIRST_SETTINGS_TOML_VERSION}, they read only the compatibility copy ${LEGACY_SETTINGS_FILE}, not ${SETTINGS_FILE}, `
      + `and settings they change are not kept: ${older.join('; ')}`,
  }
}

function attempt(name: string, fn: () => string): Check {
  try {
    return { name, ok: true, detail: fn() }
  } catch (error) {
    return { name, ok: false, detail: errorMessage(error) }
  }
}

export function runDoctor(options: DoctorOptions = {}): number {
  const out = options.out ?? ((line: string) => console.log(line))
  const given = resolve(options.workspace ?? process.cwd())
  const workspace = resolveWorkspace(given, userHomeOf({ userHome: options.userHome }))
  const home = discoverHome(workspace, userHomeOf({ userHome: options.userHome }))
  const checks: Check[] = []

  checks.push({ name: 'runtime', ok: true, detail: `jobduck ${PACKAGE_VERSION} on bun ${Bun.version}` })

  const binary = (options.binary ?? binaryIdentity()).name
  const onPath = findOnPath(options.pathEnv ?? process.env.PATH ?? '', binary)
  checks.push(onPath
    ? { name: 'path', ok: true, detail: `${binary} found at ${onPath}` }
    : { name: 'path', ok: false, detail: `not on PATH; hosts start the MCP server with \`${binary} mcp\`` })
  const olderBinaries = olderChannelBinariesCheck(binary, options.pathEnv ?? process.env.PATH ?? '', options.binaryVersion ?? readBinaryVersion)
  if (olderBinaries !== undefined) checks.push(olderBinaries)

  if (home === undefined) {
    checks.push({ name: 'home', ok: false, detail: new NoHomeError(workspace).message })
  } else {
    checks.push(...homeChecks(home))
  }

  const ctx: HostContext = {
    workspace,
    home: home ?? join(workspace, HOME_DIR),
    userHome: options.userHome,
    pathEnv: options.pathEnv,
    dryRun: true,
  }
  const hosts = allAdapters().map((host) => {
    const registered = host.install.isRegistered(ctx)
    return {
      id: host.id,
      label: host.label,
      detected: host.detect(ctx),
      registered,
      config: host.install.configPath(ctx),
      todo: registered ? host.whatIsLeft(ctx).map((step) => step.text) : [],
    }
  })

  const ok = checks.every((check) => check.ok)
  if (options.json) {
    out(JSON.stringify({ ok, home: home ?? null, checks, hosts }, null, 2))
  } else {
    if (workspace !== given) out(workspaceLine(given, workspace))
    for (const check of checks) out(`${check.warn ? 'warn' : check.ok ? 'ok  ' : 'FAIL'} ${check.name}: ${check.detail}`)
    for (const host of hosts) {
      const state = host.registered ? 'registered' : host.detected ? 'detected, not registered' : 'not detected'
      out(`     host ${host.label}: ${state} (${host.config})`)
    }
    const todo = hosts.flatMap((host) => host.todo.map((text) => `${host.label}: ${text}`))
    if (todo.length > 0) {
      out(TODO_HEADING)
      for (const line of todo) out(`     - ${line}`)
    }
  }
  return ok ? 0 : 1
}

const listed = (items: string[]) => items.length > 0 ? items.join(', ') : 'none'

export function describeMigration(report: ProfileMigrationReport): string {
  if (report.error !== undefined) return `could not import ${report.from}: ${report.error}`
  const invalid = report.invalid_fields.map((field) => `${field.key} (${field.error})`)
  const extras = [report.rename_error, report.note].filter((text) => text !== undefined).map((text) => `; ${text}`).join('')
  return `imported ${report.from} on ${report.migrated_at} (kept as ${report.backup}): fields ${listed(report.fields)}; `
    + `unknown keys ${listed(report.unknown_keys)}; invalid ${listed(invalid)}; kept verbatim ${listed(report.kept_verbatim)}`
    + extras
}

export function newerStoreMessage(version: number, latest: number): string {
  return `migration version ${version} is newer than this build's ${latest}; `
    + 'a newer jobduck channel wrote it, and this build reads it without migrating; '
    + 'run jobduck upgrade to use its newer features'
}

function sameSettings(copyText: string, settingsText: string): boolean {
  const copied = settingsTextOfCopy(copyText)
  if (copied === settingsText) return true
  try {
    return Bun.deepEquals(parseToml(copied), parseToml(settingsText))
  } catch {
    return false
  }
}

/** The copy older binaries read: fine while it matches the settings file; a change an older binary or a hand edit made there is ignored. */
function compatibilityCopyCheck(home: string): Check | undefined {
  const copy = legacySettingsPath(home)
  const settings = settingsPath(home)
  if (!existsSync(copy) || !existsSync(settings)) return undefined
  if (sameSettings(readFileSync(copy, 'utf8'), readFileSync(settings, 'utf8'))) {
    return { name: LEGACY_SETTINGS_FILE, ok: true, detail: `read-only copy of ${SETTINGS_FILE} for older jobduck binaries, up to date` }
  }
  return {
    name: LEGACY_SETTINGS_FILE,
    ok: true,
    warn: true,
    detail: `${copy} differs from ${SETTINGS_FILE}: an older jobduck or a hand edit changed it, and those changes are ignored; `
      + `make them in ${SETTINGS_FILE}, and the next settings save rewrites the copy`,
  }
}

function homeChecks(home: string): Check[] {
  const checks: Check[] = []
  checks.push(attempt('home', () => {
    ensureHome(home)
    const mode = statSync(home).mode & PERMISSION_BITS
    if (process.platform === 'win32') return home
    if (mode & NON_PRIVATE_DIR_BITS) {
      throw new Error(`${home} is mode ${mode.toString(OCTAL_RADIX)}; run chmod ${PRIVATE_DIR_MODE.toString(OCTAL_RADIX)} ${home}`)
    }
    return `${home} (mode ${mode.toString(OCTAL_RADIX)})`
  }))

  let storeAhead = false
  checks.push(attempt('database', () => {
    const db = openDb(dbPath(home))
    try {
      migrate(db)
      const version = currentVersion(db)
      const latest = loadMigrations().at(-1)?.version ?? 0
      const missing = pendingMigrations(db).map((m) => m.version)
      if (missing.length > 0) throw new Error(`migration(s) ${missing.join(', ')} not applied, expected every one up to ${latest}`)
      if (version > latest) {
        storeAhead = true
        return newerStoreMessage(version, latest)
      }
      return `migration version ${version}`
    } finally {
      db.close()
    }
  }))
  if (storeAhead) checks.at(-1)!.warn = true

  let settingFallbacks = false
  checks.push(attempt(SETTINGS_FILE, () => {
    const { settings, warnings } = readSettingsFile(settingsPath(home))
    settingFallbacks = warnings.length > 0
    const enabled = Object.entries(settings.modules).filter(([, on]) => on).map(([name]) => name)
    return [`parses; modules enabled: ${enabled.length > 0 ? enabled.join(', ') : 'none'}`, ...warnings.map(describeFallback)].join('; ')
  }))
  if (settingFallbacks) checks.at(-1)!.warn = true
  const copyCheck = compatibilityCopyCheck(home)
  if (copyCheck !== undefined) checks.push(copyCheck)

  checks.push(attempt('profile', () => {
    const db = openDb(dbPath(home))
    try {
      importLegacyProfile(db, home)
      const answered = changedFieldKeys(answeredProfile(db)).length
      const report = profileMigrationReport(db)
      if (report?.error !== undefined) throw new Error(describeMigration(report))
      const detail = `${answered} field(s) answered, all valid`
      return report === undefined ? detail : `${detail}; ${describeMigration(report)}`
    } finally {
      db.close()
    }
  }))

  checks.push(attempt('skills', () => {
    const dir = installedSkillsPath(home)
    const versionFile = join(dir, SKILLS_VERSION_FILE)
    const names = skillNames()
    const installed = names.filter((name) => existsSync(join(dir, name, SKILL_FILE)))
    if (!existsSync(versionFile)) return `${installed.length} installed (run jobduck init to install)`
    const version = readFileSync(versionFile, 'utf8').trim()
    const missing = names.filter((name) => !installed.includes(name))
    if (missing.length > 0) throw new Error(`missing ${missing.join(', ')} (version ${version}); run jobduck init`)
    return `${installed.length} installed (version ${version})`
  }))
  const skills = checks.at(-1)!
  const stamped = join(installedSkillsPath(home), SKILLS_VERSION_FILE)
  const installedVersion = existsSync(stamped) ? readFileSync(stamped, 'utf8').trim() : null
  const merges = pendingMerges(home)
  const stale = staleSkillDetail(home, merges)
  if (skills.ok && stale !== undefined) {
    skills.warn = true
    skills.detail = `${skills.detail}; ${stale}`
  } else if (skills.ok && installedVersion !== null && installedVersion !== PACKAGE_VERSION) {
    skills.warn = true
    skills.detail = `version ${installedVersion} installed, jobduck is ${PACKAGE_VERSION}; ${INIT_UPDATES_HINT}`
  }
  if (merges.length > 0) {
    checks.push({
      name: 'skill merges',
      ok: true,
      warn: true,
      detail: `${merges.length} waiting for your agent: ${merges.map((merge) => merge.path).join(', ')}; it merges this build's changes into your edits at its next session start`,
    })
  }
  return checks
}
