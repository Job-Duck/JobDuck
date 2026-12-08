import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import pkg from '../../../package.json'
import { SKILL_EVALS_DIR, SKILLS, TEMPLATES } from './assets'
import { binaryIdentity, opensStoreCopy } from './binary'
import { copyStoreOnce, storeCopySidecar } from './store-copy'

export const HOME_DIR = '.jobduck'
export const DB_FILE = 'jobduck.db'
export const BACKUPS_DIR = 'backups'
export const COPIES_DIR = 'copies'
export const PERMISSIONS_FILE = 'permissions.toml'
export const SKILLS_DIR = 'skills'
export const SKILLS_VERSION_FILE = '.version'
export const DASHBOARD_STATE_FILE = 'dashboard.json'
export const IMPORTS_FILE = 'imports.json'
export const PACKAGE_VERSION: string = pkg.version
export const PRIVATE_FILE_MODE = 0o600
export const PRIVATE_DIR_MODE = 0o700
export const EXECUTABLE_FILE_MODE = 0o755

export class NoHomeError extends Error {
  constructor(readonly start: string) {
    super(`No Job Duck home in ${start} or any folder above it: run jobduck init in a dedicated folder, or set JOBDUCK_HOME.`)
    this.name = 'NoHomeError'
  }
}

export function isMarkedHome(dir: string): boolean {
  return [DB_FILE, PERMISSIONS_FILE].some((file) => existsSync(join(dir, file)))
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
  const rel = relative(holder, folder)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) ? holder : folder
}

export function storePath(home = jobduckHome(), identity = binaryIdentity()): string {
  return opensStoreCopy(identity) ? join(home, COPIES_DIR, `${identity.suffix}.db`) : join(home, DB_FILE)
}

export function dbPath(home = jobduckHome(), identity = binaryIdentity()): string {
  const path = storePath(home, identity)
  if (opensStoreCopy(identity)) copyStoreOnce(join(home, DB_FILE), path)
  return path
}

export function storeStatePath(file: string, home = jobduckHome(), identity = binaryIdentity()): string {
  return opensStoreCopy(identity) ? storeCopySidecar(storePath(home, identity), file) : join(home, file)
}

export const permissionsPath = (home = jobduckHome()) => join(home, PERMISSIONS_FILE)
export const installedSkillsPath = (home = jobduckHome()) => join(home, SKILLS_DIR)
export const dashboardStatePath = (home = jobduckHome(), identity = binaryIdentity()) =>
  storeStatePath(DASHBOARD_STATE_FILE, home, identity)

export function skillNames(): string[] {
  return Object.keys(SKILLS).sort()
}

export function installableSkillFiles(name: string): Array<[path: string, text: string]> {
  return Object.entries(SKILLS[name] ?? {})
    .filter(([path]) => !path.startsWith(`${SKILL_EVALS_DIR}/`))
    .sort(([a], [b]) => a.localeCompare(b))
}

const legacySkillFile = (target: string, name: string) => join(target, `${name.replace(/^jobduck-/, '')}.md`)

export function skillsUpToDate(home = jobduckHome()): boolean {
  const target = installedSkillsPath(home)
  const versionFile = join(target, SKILLS_VERSION_FILE)
  if (!existsSync(versionFile) || readFileSync(versionFile, 'utf8').trim() !== PACKAGE_VERSION) return false
  return skillNames().every((name) => !existsSync(legacySkillFile(target, name)) && installableSkillFiles(name).every(([path, text]) => {
    const installed = join(target, name, path)
    return existsSync(installed) && readFileSync(installed, 'utf8') === text
  }))
}

export function installSkills(home = jobduckHome()): string[] {
  const target = installedSkillsPath(home)
  mkdirSync(target, { recursive: true, mode: PRIVATE_DIR_MODE })
  const written: string[] = []
  for (const name of skillNames()) {
    for (const [file, text] of installableSkillFiles(name)) {
      const path = join(target, name, file)
      mkdirSync(dirname(path), { recursive: true, mode: PRIVATE_DIR_MODE })
      writeFileSync(path, text, { mode: PRIVATE_FILE_MODE })
      chmodSync(path, PRIVATE_FILE_MODE)
      written.push(path)
    }
    rmSync(legacySkillFile(target, name), { force: true })
  }
  const versionFile = join(target, SKILLS_VERSION_FILE)
  writeFileSync(versionFile, `${PACKAGE_VERSION}\n`, { mode: PRIVATE_FILE_MODE })
  chmodSync(versionFile, PRIVATE_FILE_MODE)
  return written
}

export function refreshStaleSkills(home = jobduckHome()): boolean {
  if (!existsSync(home) || skillsUpToDate(home)) return false
  installSkills(home)
  return true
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
  for (const file of [PERMISSIONS_FILE]) {
    const target = join(home, file)
    if (existsSync(target)) continue
    writeFileSync(target, TEMPLATES[file]!, { mode: PRIVATE_FILE_MODE })
    chmodSync(target, PRIVATE_FILE_MODE)
    created.push(target)
  }
  return { home, created }
}
