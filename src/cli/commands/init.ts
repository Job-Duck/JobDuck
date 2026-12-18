import { existsSync, mkdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline/promises'
import type { DashboardView } from '../../dashboard/server'
import { openDb } from '../../engine/db/client'
import { importLegacyProfile } from '../../engine/db/profile-migration'
import { migrate, pendingMigrations } from '../../engine/db/migrate'
import { isWorkspaceLocal, userHomeOf } from '../../adapters/common/workspace'
import type { FileChange, HostAdapter, HostContext } from '../../adapters/host-adapter'
import { adapterById, detectedAdapters } from '../../adapters/registry'
import {
  HOME_DIR, INBOX_DIR, PACKAGE_VERSION, SETTINGS_FILE, dbPath, discoverHome, ensureHome, findHome, installHomeSkills, legacySettingsPath,
  installedSkillsPath, resolveWorkspace, skillNames, skillsUpToDate, storePath,
} from '../../engine/common/paths'
import type { Env } from '../../engine/common/deps'
import { errorMessage } from '../../engine/common/errors'
import { writePrivateFile } from '../../engine/common/files'
import { pendingMerges, recordManagedWorkspace } from '../../engine/common/managed'
import { UPLOAD_FOLDERS, UPLOAD_KINDS } from '../../engine/settings/settings'
import { launchDashboard } from './dashboard'

export interface InitOptions extends Pick<Env, 'userHome' | 'pathEnv'> {
  workspace?: string
  home?: string
  hosts?: string[]
  dryRun?: boolean
  diff?: boolean
  yes?: boolean
  isTTY?: boolean
  dashboard?: boolean
  launchDashboard?: (options: { view: DashboardView; workspace: string; home: string }) => Promise<string>
  out?: (line: string) => void
  err?: (line: string) => void
  confirm?: (question: string) => Promise<boolean>
}

type Verb = 'create' | 'update' | 'merge'
const PRESENT: Record<Verb, string> = { create: 'create', update: 'update', merge: 'keep your edits, queue a merge for' }
const PAST: Record<Verb, string> = { create: 'created', update: 'updated', merge: 'kept your edits, queued a merge for' }

async function promptYesNo(question: string): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim())
  } finally {
    rl.close()
  }
}

export function selectHosts(ctx: HostContext, names?: string[]): HostAdapter[] {
  if (names && names.length > 0) return [...new Set(names)].map(adapterById)
  return detectedAdapters(ctx)
}

function dedupe(changes: FileChange[]): FileChange[] {
  const seen = new Set<string>()
  return changes.filter((change) => !seen.has(change.path) && seen.add(change.path))
}

const slashes = (path: string) => path.split(sep).join('/')

export function shortPath(path: string, ctx: HostContext): string {
  const workspace = ctx.workspace.endsWith(sep) ? ctx.workspace : `${ctx.workspace}${sep}`
  if (path.startsWith(workspace)) return slashes(path.slice(workspace.length))
  const home = resolve(userHomeOf(ctx))
  if (path === home) return '~'
  const homePrefix = home.endsWith(sep) ? home : `${home}${sep}`
  if (path.startsWith(homePrefix)) return `~/${slashes(path.slice(homePrefix.length))}`
  return path
}

function verbOf(change: FileChange): Verb {
  if (change.pendingMerge) return 'merge'
  return change.before === null ? 'create' : 'update'
}

const skillsWord = (count: number) => `${count} skill${count === 1 ? '' : 's'}`

/** What installing the home's skills did: the skills with a file written now, and those kept because the user edited them. */
export function skillInstallLines(written: readonly string[], kept: readonly string[], dir: string): string[] {
  const lines = [
    ...(written.length > 0 ? [`installed ${skillsWord(written.length)} to ${dir}`] : []),
    ...(kept.length > 0 ? [`kept your edits to ${skillsWord(kept.length)} in ${dir}: ${kept.join(', ')}`] : []),
  ]
  return lines.length > 0 ? lines : [`skills in ${dir} are up to date`]
}

export function planLines(changes: FileChange[], ctx: HostContext, tense: 'present' | 'past' = 'present'): string[] {
  const skillFile = new RegExp(`^(.*)[\\\\/](${skillNames().join('|')})[\\\\/].+$`)
  const entries: Array<{ verb: Verb; label: string; skills: Set<string> }> = []
  const groups = new Map<string, number>()
  for (const change of changes) {
    const match = skillFile.exec(change.path)
    if (!match) {
      entries.push({ verb: verbOf(change), label: shortPath(change.path, ctx), skills: new Set() })
      continue
    }
    const [, dir, skill] = match as unknown as [string, string, string]
    const group = `${dir}\0${change.pendingMerge ? 'merge' : 'install'}`
    const index = groups.get(group)
    if (index === undefined) {
      groups.set(group, entries.length)
      entries.push({ verb: verbOf(change), label: `${shortPath(dir, ctx)}/jobduck-*/`, skills: new Set([skill]) })
    } else {
      const entry = entries[index]!
      entry.skills.add(skill)
      if (entry.verb !== verbOf(change) && !change.pendingMerge) entry.verb = 'update'
    }
  }
  return entries.map(({ verb, label, skills }) => {
    const word = (tense === 'past' ? PAST : PRESENT)[verb]
    return skills.size > 1 ? `${word} ${label} (${skills.size} skill folders)` : `${word} ${label}`
  })
}

const GITIGNORE = '.gitignore'

function homePlan(home: string, local: boolean, show: (path: string) => string): string[] {
  const steps: string[] = []
  if (!existsSync(home)) steps.push(`create ${show(home)} (mode 0700)`)
  if (local && !existsSync(resolve(home, GITIGNORE))) steps.push(`create ${show(resolve(home, GITIGNORE))} so git ignores the home`)
  const renamesLegacy = !existsSync(resolve(home, SETTINGS_FILE)) && existsSync(legacySettingsPath(home))
  if (renamesLegacy) steps.push(`rename ${show(legacySettingsPath(home))} to ${SETTINGS_FILE}`)
  const templates = [SETTINGS_FILE].filter((file) => !renamesLegacy && !existsSync(resolve(home, file)))
  if (templates.length > 0) {
    steps.push(`create ${templates.map((file) => show(resolve(home, file))).join(' and ')} from templates`)
  }
  if (!skillsUpToDate(home)) {
    steps.push(`install ${skillNames().length} skills (version ${PACKAGE_VERSION}) to ${show(installedSkillsPath(home))}`)
  }
  const db = storePath(home)
  if (!existsSync(db)) {
    steps.push(`create ${show(db)} and apply migrations ${pendingMigrations(null).map((m) => m.version).join(', ')}`)
  } else {
    const conn = openDb(db, { readonly: true })
    try {
      const pending = pendingMigrations(conn)
      if (pending.length > 0) steps.push(`apply migrations ${pending.map((m) => m.version).join(', ')} to ${show(db)}`)
    } finally {
      conn.close()
    }
  }
  return steps
}

export const WORKSPACE_FOLDERS: readonly string[] = [INBOX_DIR, ...UPLOAD_KINDS.map((kind) => UPLOAD_FOLDERS[kind])]
const PROJECT_MARKERS = ['.git', 'package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle']

type WorkspaceContext = Pick<HostContext, 'workspace' | 'userHome'>

export function isDedicatedWorkspace(ctx: WorkspaceContext): boolean {
  if (resolve(ctx.workspace) === resolve(userHomeOf(ctx))) return false
  return !PROJECT_MARKERS.some((marker) => existsSync(join(ctx.workspace, marker)))
}

function missingFolders(ctx: HostContext): string[] {
  if (!isDedicatedWorkspace(ctx)) return []
  return WORKSPACE_FOLDERS.filter((folder) => !existsSync(join(ctx.workspace, folder)))
}

export function chooseHome(ctx: WorkspaceContext, flag?: string): string | undefined {
  if (flag) return resolve(ctx.workspace, flag)
  if (process.env.JOBDUCK_HOME) return resolve(process.env.JOBDUCK_HOME)
  const found = findHome(ctx.workspace, userHomeOf(ctx))
  if (found) return found
  return isDedicatedWorkspace(ctx) ? join(resolve(ctx.workspace), HOME_DIR) : undefined
}

export const workspaceLine = (given: string, workspace: string) =>
  `Workspace: ${workspace}${workspace === given ? '' : ` (holds ${HOME_DIR}/)`}`

export const DEDICATED_TIP = [
  'Tip: Job Duck works best in a folder of its own, where your CVs, cover letters, imports and the',
  "agent's notes stay together. This folder looks like a code project or your home folder, so no",
  'document folders were created here. For example: mkdir ~/JobDuck && cd ~/JobDuck && jobduck init',
]

export async function runInit(options: InitOptions = {}): Promise<number> {
  const out = options.out ?? ((line: string) => console.log(line))
  const err = options.err ?? ((line: string) => console.error(line))
  const given = resolve(options.workspace ?? process.cwd())
  const workspace = resolveWorkspace(given, userHomeOf({ userHome: options.userHome }))
  const home = chooseHome({ workspace: given, userHome: options.userHome }, options.home)
  if (home === undefined) {
    err(`No Job Duck home for ${given}: pass --home <dir> or set JOBDUCK_HOME to keep one for this folder anyway.`)
    for (const line of DEDICATED_TIP) err(line)
    return 1
  }
  const ctx: HostContext = { workspace, home, userHome: options.userHome, pathEnv: options.pathEnv, dryRun: true }
  const local = isWorkspaceLocal(ctx)
  const show = (path: string) => shortPath(path, ctx)
  const hosts = selectHosts(ctx, options.hosts)
  const folders = missingFolders(ctx)
  const steps = homePlan(home, local, show)
  if (folders.length > 0) steps.push(`create ${folders.map((folder) => `${folder}/`).join(', ')} for your documents`)
  const changes = dedupe(hosts.flatMap((host) => host.install.register(ctx)))

  out(`Job Duck home: ${show(home)}`)
  out(workspaceLine(given, workspace))
  out(`Hosts: ${hosts.length > 0 ? hosts.map((host) => host.label).join(', ') : 'none detected (use --hosts)'}`)
  if (steps.length === 0 && changes.length === 0) {
    out('Nothing to do.')
  } else {
    out('')
    for (const step of steps) out(`- ${step}`)
    for (const line of planLines(changes, ctx)) out(`- ${line}`)
    out('')
    if (options.diff) {
      for (const change of changes) out(change.diff)
    } else if (changes.length > 0) {
      out('Pass --diff to see every change in full.')
    }
  }
  if (!isDedicatedWorkspace(ctx)) for (const line of DEDICATED_TIP) out(line)

  const isTTY = options.isTTY ?? Boolean(process.stdin.isTTY && process.stdout.isTTY)
  if (options.dryRun) {
    out('Dry run: nothing written.')
    return 0
  }
  if (!options.yes) {
    if (!isTTY) {
      out('Not a terminal: pass --yes to apply or --dry-run to preview.')
      return 1
    }
    if (!(await (options.confirm ?? promptYesNo)('Apply these changes?'))) {
      out('Aborted.')
      return 1
    }
  }

  const { created } = ensureHome(home)
  const gitignore = join(home, GITIGNORE)
  if (local && !existsSync(gitignore)) {
    writePrivateFile(gitignore, '*\n')
    created.push(gitignore)
  }
  const skillsDir = installedSkillsPath(home)
  const skillInstall = installHomeSkills(home)
  const skillsOf = (paths: string[]) => [...new Set(paths.map((path) => relative(skillsDir, path).split(sep)[0]!))].sort()
  const db = openDb(dbPath(home))
  let applied: number[]
  try {
    applied = migrate(db)
    importLegacyProfile(db, home)
  } finally {
    db.close()
  }
  const written = dedupe(hosts.flatMap((host) => host.install.register({ ...ctx, dryRun: false })))
  if (hosts.length > 0) recordManagedWorkspace(home, workspace)
  for (const folder of folders) mkdirSync(join(ctx.workspace, folder), { recursive: true })
  for (const path of created) out(`created ${show(path)}`)
  for (const line of skillInstallLines(skillsOf(skillInstall.written), skillsOf(skillInstall.kept), show(skillsDir))) out(line)
  if (applied.length > 0) out(`applied migrations ${applied.join(', ')}`)
  for (const line of planLines(written, ctx, 'past')) out(line)
  if (folders.length > 0) out(`created ${folders.map((folder) => `${folder}/`).join(', ')}`)
  const merges = pendingMerges(home).length
  if (merges > 0) out(`kept your edits to ${merges} installed file${merges === 1 ? '' : 's'}; your agent merges this build's changes into them at its next session start`)
  for (const step of hosts.flatMap((host) => host.whatIsLeft(ctx))) if (step.atInstall) out(step.text)
  if (hosts.length > 0) await finishSetup(ctx, isTTY, options, out)
  return 0
}

async function finishSetup(ctx: HostContext, isTTY: boolean, options: InitOptions, out: (line: string) => void) {
  const { workspace, home } = ctx
  out('Done. Open your agent in this workspace once the setup wizard is finished.')
  if (isTTY && options.dashboard !== false) {
    try {
      const url = await (options.launchDashboard ?? launchDashboard)({ view: 'welcome', workspace, home })
      out(`Finish setup in your browser: ${url}`)
      return
    } catch (error) {
      out(`Could not start the dashboard: ${errorMessage(error)}`)
    }
  }
  const elsewhere = workspace === resolve(process.cwd()) ? '' : ` --workspace ${JSON.stringify(workspace)}`
  const env = home === discoverHome(workspace, userHomeOf(ctx)) ? '' : `JOBDUCK_HOME=${JSON.stringify(home)} `
  out(`Finish setup in your browser: ${env}jobduck dashboard --background --view welcome${elsewhere}`)
  out(existsSync(join(workspace, INBOX_DIR))
    ? 'To fill in your profile later, drop your resume or LinkedIn PDF in inbox/, or run: jobduck dashboard --view profile'
    : 'To fill in your profile later, run: jobduck dashboard --view profile')
}
