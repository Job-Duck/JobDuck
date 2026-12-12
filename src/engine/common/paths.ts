import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import pkg from '../../../package.json'
import { SKILL_EVALS_DIR, SKILLS, TEMPLATES } from './assets'
import { isInside, readIfExists, writePrivateFile } from './files'
import { type ManagedText, syncManaged } from './managed'
import { PRIVATE_DIR_MODE } from './modes'
import { shippedFlatSkillKey, shippedSkillKey, wasShipped } from './shipped'

export { EXECUTABLE_FILE_MODE, PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from './modes'

export const HOME_DIR = '.jobduck'
export const DB_FILE = 'jobduck.db'
export const BACKUPS_DIR = 'backups'
export const SETTINGS_FILE = 'settings.toml'
/** The settings file's name in older binaries: it still marks a home, is renamed to `SETTINGS_FILE` on first read, and then holds the compatibility copy. */
export const LEGACY_SETTINGS_FILE = 'permissions.toml'
/** Opens the copy of `SETTINGS_FILE` written under `LEGACY_SETTINGS_FILE` for older binaries; TOML comments, so they parse it unchanged. */
export const COMPATIBILITY_COPY_HEADER = [
  `# Read-only copy of ${SETTINGS_FILE} for older jobduck binaries, which read only ${LEGACY_SETTINGS_FILE}.`,
  `# Job Duck rewrites it on every settings save and ignores changes made here: make them in ${SETTINGS_FILE}.`,
].map((line) => `${line}\n`).join('')
export const SKILLS_DIR = 'skills'
export const SKILLS_VERSION_FILE = '.version'
export const DASHBOARD_STATE_FILE = 'dashboard.json'
export const IMPORTS_FILE = 'imports.json'
export const INBOX_DIR = 'inbox'
export const LOGS_DIR = 'logs'
export const PACKAGE_VERSION: string = pkg.version

export class NoHomeError extends Error {
  constructor(readonly start: string) {
    super(`No Job Duck home in ${start} or any folder above it: run jobduck init in a dedicated folder, or set JOBDUCK_HOME.`)
    this.name = 'NoHomeError'
  }
}

export function isMarkedHome(dir: string): boolean {
  return [DB_FILE, SETTINGS_FILE, LEGACY_SETTINGS_FILE].some((file) => existsSync(join(dir, file)))
}

export function findHome(start: string, userHome = homedir()): string | undefined {
  const skipped = resolve(userHome)
  let dir = resolve(start)
  while (true) {
    const candidate = join(dir, HOME_DIR)
    if (dir !== skipped && isMarkedHome(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

export function discoverHome(start = process.cwd(), userHome = homedir()): string | undefined {
  const fromEnv = process.env.JOBDUCK_HOME
  return fromEnv ? resolve(fromEnv) : findHome(start, userHome)
}

export function jobduckHome(start = process.cwd(), userHome = homedir()): string {
  const home = discoverHome(start, userHome)
  if (home === undefined) throw new NoHomeError(resolve(start))
  return home
}

export function resolveWorkspace(start: string, userHome = homedir()): string {
  const folder = resolve(start)
  const home = discoverHome(folder, userHome)
  if (home === undefined) return folder
  const holder = dirname(home)
  if (basename(home) !== HOME_DIR || holder === resolve(userHome)) return folder
  return isInside(holder, folder) ? holder : folder
}

export const storePath = (home = jobduckHome()): string => join(home, DB_FILE)

export const dbPath = (home = jobduckHome()): string => storePath(home)

export const storeStatePath = (file: string, home = jobduckHome()): string => join(home, file)

export const legacySettingsPath = (home = jobduckHome()) => join(home, LEGACY_SETTINGS_FILE)

export const compatibilityCopyOf = (settingsText: string): string => `${COMPATIBILITY_COPY_HEADER}${settingsText}`

/** The settings text a compatibility copy holds, without its header; text without the header is returned whole. */
export const settingsTextOfCopy = (copyText: string): string =>
  copyText.startsWith(COMPATIBILITY_COPY_HEADER) ? copyText.slice(COMPATIBILITY_COPY_HEADER.length) : copyText

/** Writes a settings file and, beside it, its compatibility copy under `LEGACY_SETTINGS_FILE`. */
export function writeSettingsFile(path: string, text: string): void {
  writePrivateFile(path, text)
  writeCompatibilityCopy(path, text)
}

const writeCompatibilityCopy = (settingsFile: string, text: string) =>
  writePrivateFile(join(dirname(settingsFile), LEGACY_SETTINGS_FILE), compatibilityCopyOf(text))

/**
 * Renames a home's legacy settings file to `SETTINGS_FILE` when only the legacy one exists, then writes the compatibility copy;
 * with both, `SETTINGS_FILE` wins and the legacy one stays. With only `SETTINGS_FILE`, writes the missing copy so an older binary
 * does not recreate a default one. Returns whether it renamed.
 */
export function migrateLegacySettings(home: string): boolean {
  const target = join(home, SETTINGS_FILE)
  const legacy = legacySettingsPath(home)
  if (existsSync(target)) {
    if (!existsSync(legacy)) writeCompatibilityCopy(target, readFileSync(target, 'utf8'))
    return false
  }
  if (!existsSync(legacy)) return false
  try {
    renameSync(legacy, target)
  } catch (error) {
    if (existsSync(target)) return false
    throw error
  }
  writeSettingsFile(target, readFileSync(target, 'utf8'))
  return true
}

export function settingsPath(home = jobduckHome()): string {
  migrateLegacySettings(home)
  return join(home, SETTINGS_FILE)
}
export const installedSkillsPath = (home = jobduckHome()) => join(home, SKILLS_DIR)
export const dashboardStatePath = (home = jobduckHome()) => storeStatePath(DASHBOARD_STATE_FILE, home)

export function skillNames(): string[] {
  return Object.keys(SKILLS).sort()
}

export function installableSkillFiles(name: string): Array<[path: string, text: string]> {
  return Object.entries(SKILLS[name] ?? {})
    .filter(([path]) => !path.startsWith(`${SKILL_EVALS_DIR}/`))
    .sort(([a], [b]) => a.localeCompare(b))
}

const SKILL_PREFIX = 'jobduck-'
const LEGACY_SKILL_EXTENSION = '.md'

/** The skill folder name of a flat skill file name from builds before the skill folders, such as `cv.md`; null for any other file. */
export function skillOfLegacyFile(file: string): string | null {
  if (!file.endsWith(LEGACY_SKILL_EXTENSION) || file.includes('/')) return null
  return `${SKILL_PREFIX}${file.slice(0, -LEGACY_SKILL_EXTENSION.length)}`
}

const legacySkillFile = (target: string, name: string) =>
  join(target, `${name.startsWith(SKILL_PREFIX) ? name.slice(SKILL_PREFIX.length) : name}${LEGACY_SKILL_EXTENSION}`)

/** The flat skill files older builds left in the home, each with whether it still holds a text Job Duck shipped. */
function legacySkillFiles(home: string): Array<{ path: string; shipped: boolean }> {
  const target = installedSkillsPath(home)
  return skillNames().flatMap((name) => {
    const path = legacySkillFile(target, name)
    const text = readIfExists(path)
    return text === undefined ? [] : [{ path, shipped: wasShipped(shippedFlatSkillKey(name), text) }]
  })
}

/** Flat skill files from older builds that the user edited: the refresh leaves them in place for the user to move or delete. */
export function editedLegacySkillFiles(home = jobduckHome()): string[] {
  return legacySkillFiles(home).filter((file) => !file.shipped).map((file) => file.path)
}

export function skillsUpToDate(home = jobduckHome()): boolean {
  const target = installedSkillsPath(home)
  const versionFile = join(target, SKILLS_VERSION_FILE)
  if (!existsSync(versionFile) || readFileSync(versionFile, 'utf8').trim() !== PACKAGE_VERSION) return false
  if (legacySkillFiles(home).some((file) => file.shipped)) return false
  return skillNames().every((name) => installableSkillFiles(name).every(([path, text]) => {
    const installed = join(target, name, path)
    return existsSync(installed) && readFileSync(installed, 'utf8') === text
  }))
}

export function homeSkillTexts(home = jobduckHome()): ManagedText[] {
  const target = installedSkillsPath(home)
  return skillNames().flatMap((name) => installableSkillFiles(name)
    .map(([file, text]): ManagedText => ({
      path: join(target, name, file),
      text,
      region: 'file',
      private: true,
      shipped: (part) => wasShipped(shippedSkillKey(name, file), part),
    })))
}

export interface SkillInstall {
  /** The files that hold this build's text, whether written now or already. */
  current: string[]
  /** The files written now. */
  written: string[]
  /** The files the user edited, kept and queued for the agent to merge. */
  kept: string[]
}

/**
 * Installs the home's skill copies through the managed-file sync and removes the flat skill files older builds left,
 * unless the user edited one.
 */
export function installHomeSkills(home = jobduckHome()): SkillInstall {
  const target = installedSkillsPath(home)
  mkdirSync(target, { recursive: true, mode: PRIVATE_DIR_MODE })
  const outcomes = syncManaged(home, homeSkillTexts(home), { dryRun: false })
  for (const legacy of legacySkillFiles(home)) if (legacy.shipped) rmSync(legacy.path, { force: true })
  writePrivateFile(join(target, SKILLS_VERSION_FILE), `${PACKAGE_VERSION}\n`)
  const paths = (keep: (action: string) => boolean) => outcomes.filter((outcome) => keep(outcome.action)).map((outcome) => outcome.file.path)
  return { current: paths((action) => action !== 'merge'), written: paths((action) => action === 'write'), kept: paths((action) => action === 'merge') }
}

/** Installs the home's skill copies; returns the paths that hold this build's text. */
export function installSkills(home = jobduckHome()): string[] {
  return installHomeSkills(home).current
}

export interface EnsureHomeResult {
  home: string
  created: string[]
}

export function ensureHome(home = jobduckHome()): EnsureHomeResult {
  const created: string[] = []
  if (!existsSync(home)) {
    mkdirSync(home, { recursive: true, mode: PRIVATE_DIR_MODE })
    chmodSync(home, PRIVATE_DIR_MODE)
    created.push(home)
  }
  migrateLegacySettings(home)
  for (const file of [SETTINGS_FILE]) {
    const target = join(home, file)
    if (existsSync(target)) continue
    writeSettingsFile(target, TEMPLATES[file]!)
    created.push(target)
  }
  return { home, created }
}
