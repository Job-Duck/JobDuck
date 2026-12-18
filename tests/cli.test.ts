import { afterEach, beforeEach, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, closeWithoutWalFiles, sandbox, snapshot } from './helpers'
import { openDb } from '../src/engine/db/client'
import { writeProfileFields } from '../src/engine/db/profile-store'
import { BROWSER_SITE_PERMISSION_STEP, claudeCode } from '../src/adapters/claude-code'
import { CODEX_TRUST_NOTE, codex } from '../src/adapters/codex'
import { gemini } from '../src/adapters/gemini'
import { mergeAgentsMd } from '../src/adapters/common/agents-file'
import { allAdapters } from '../src/adapters/registry'
import { TODO_HEADING, runDoctor } from '../src/cli/commands/doctor'
import { runInit, skillInstallLines } from '../src/cli/commands/init'
import { DASHBOARD_VIEWS } from '../src/dashboard/server'
import { LEGACY_SETTINGS_FILE, PACKAGE_VERSION, dbPath, homeSkillTexts, installSkills, settingsPath } from '../src/engine/common/paths'
import { type ManagedText, pendingMerges, syncManaged } from '../src/engine/common/managed'

const SKILLS = ['apply', 'augment', 'cv', 'find', 'follow-up', 'interview', 'interview-mail', 'network', 'setup', 'sort-mail', 'track']

let box: Sandbox
let lines: string[]
const out = (line: string) => { lines.push(line) }

beforeEach(() => {
  box = sandbox()
  lines = []
})
afterEach(() => box.cleanup())

function fixtures() {
  mkdirSync(join(box.userHome, '.codex'))
  writeFileSync(join(box.userHome, '.codex', 'config.toml'), 'model = "o3"\n')
  mkdirSync(join(box.userHome, '.gemini'))
  writeFileSync(join(box.userHome, '.gemini', 'settings.json'), '{"theme":"Dracula"}\n')
  writeFileSync(join(box.workspace, 'CLAUDE.md'), '# Project\n')
}

const base = () => ({ workspace: box.workspace, userHome: box.userHome, pathEnv: '', isTTY: false, out })

function doctorBase() {
  const bin = join(box.root, 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'jobduck'), '#!/bin/sh\n', { mode: 0o755 })
  return { ...base(), pathEnv: bin }
}

test('init --dry-run --diff prints the three host diffs and touches nothing', async () => {
  fixtures()
  const before = snapshot(box.root)
  const code = await runInit({ ...base(), hosts: ['claude', 'codex', 'gemini'], dryRun: true, diff: true })
  expect(code).toBe(0)
  expect(snapshot(box.root)).toEqual(before)
  expect(existsSync(box.home)).toBe(false)
  const text = lines.join('\n')
  expect(text).toContain(`+++ ${join(box.workspace, '.mcp.json')}`)
  expect(text).toContain(`+++ ${join(box.userHome, '.codex', 'config.toml')}`)
  expect(text).toContain(`+++ ${join(box.userHome, '.gemini', 'settings.json')}`)
  expect(text).toContain('Dry run: nothing written.')
})

test('init --dry-run --diff for claude and codex diffs one SKILL.md pointer per skill and host', async () => {
  const before = snapshot(box.root)
  expect(await runInit({ ...base(), hosts: ['claude', 'codex'], dryRun: true, diff: true })).toBe(0)
  expect(snapshot(box.root)).toEqual(before)
  const pointers = lines.join('\n').split('\n').filter((line) => /^\+\+\+ .*\/SKILL\.md$/.test(line))
  expect(pointers).toHaveLength(SKILLS.length * 2)
  for (const name of SKILLS) {
    expect(pointers).toContain(`+++ ${join(box.workspace, '.claude', 'skills', `jobduck-${name}`, 'SKILL.md')}`)
    expect(pointers).toContain(`+++ ${join(box.workspace, '.agents', 'skills', `jobduck-${name}`, 'SKILL.md')}`)
  }
  expect(lines.some((line) => line.startsWith(`- install ${SKILLS.length} skills`))).toBe(true)
})

test('init --dry-run without --diff prints one line per file and groups the skill folders', async () => {
  fixtures()
  expect(await runInit({ ...base(), hosts: ['claude', 'codex'], dryRun: true })).toBe(0)
  expect(lines).toContain(`Job Duck home: ${box.home}`)
  expect(lines).toContain('- create .mcp.json')
  expect(lines).toContain('- create AGENTS.md')
  expect(lines).toContain('- update CLAUDE.md')
  expect(lines).toContain(`- create .claude/skills/jobduck-*/ (${SKILLS.length} skill folders)`)
  expect(lines).toContain('- update ~/.codex/config.toml')
  expect(lines).toContain(`- create .agents/skills/jobduck-*/ (${SKILLS.length} skill folders)`)
  expect(lines).toContain('Pass --diff to see every change in full.')
  expect(lines).toContain('- create inbox/, cv/, cover-letters/, documents/portfolio/, documents/transcript/ for your documents')
  expect(lines.filter((line) => line.startsWith('- '))).toHaveLength(11)
  expect(lines.some((line) => /^[-+@]{2,3} /.test(line))).toBe(false)
  expect(lines.some((line) => line.includes(box.workspace) && line !== `Workspace: ${box.workspace}`)).toBe(false)
})

test('init without --yes refuses on a non-TTY and writes nothing', async () => {
  fixtures()
  const before = snapshot(box.root)
  expect(await runInit({ ...base(), hosts: ['codex'], isTTY: false })).toBe(1)
  expect(snapshot(box.root)).toEqual(before)
})

test('init asks on a TTY and aborts on no', async () => {
  const before = snapshot(box.root)
  expect(await runInit({ ...base(), hosts: ['codex'], isTTY: true, confirm: async () => false })).toBe(1)
  expect(snapshot(box.root)).toEqual(before)
})

test('init --yes creates the home, migrates, and registers hosts; doctor then passes', async () => {
  fixtures()
  expect(await runInit({ ...base(), hosts: ['claude', 'codex', 'gemini'], yes: true })).toBe(0)
  expect(lines).toContain(`created .claude/skills/jobduck-*/ (${SKILLS.length} skill folders)`)
  expect(lines).toContain('updated ~/.codex/config.toml')
  expect(lines.filter((line) => line.startsWith('installed ')).map((line) => line.split(' ')[1])).toEqual([String(SKILLS.length)])
  expect(lines).toContain('Done. Open your agent in this workspace once the setup wizard is finished.')
  expect(lines.some((line) => line.startsWith('Finish setup in your browser: jobduck dashboard --background --view welcome'))).toBe(true)
  expect(lines.some((line) => line.includes('set up Job Duck'))).toBe(false)
  for (const file of ['jobduck.db', 'settings.toml']) expect(existsSync(join(box.home, file))).toBe(true)
  for (const file of ['.mcp.json', 'AGENTS.md', 'GEMINI.md']) expect(existsSync(join(box.workspace, file))).toBe(true)
  const skills = join(box.home, 'skills')
  for (const name of SKILLS) {
    expect(statSync(join(skills, `jobduck-${name}`, 'SKILL.md')).mode & 0o777).toBe(0o600)
    expect(existsSync(join(box.workspace, '.claude', 'skills', `jobduck-${name}`, 'SKILL.md'))).toBe(true)
  }
  expect(readFileSync(join(skills, '.version'), 'utf8').trim()).toBe(PACKAGE_VERSION)

  lines = []
  expect(await runInit({ ...base(), hosts: ['claude', 'codex', 'gemini'], dryRun: true })).toBe(0)
  expect(lines).toContain('Nothing to do.')

  lines = []
  expect(runDoctor({ ...doctorBase(), json: true })).toBe(0)
  const report = JSON.parse(lines.join('\n'))
  expect(report.checks.find((c: { name: string }) => c.name === 'database').detail).toBe('migration version 34')
  expect(report.checks.find((c: { name: string }) => c.name === 'runtime').detail).toBe(`jobduck ${PACKAGE_VERSION} on bun ${Bun.version}`)
  expect(report.checks.find((c: { name: string }) => c.name === 'path').detail).toBe(`jobduck found at ${join(box.root, 'bin', 'jobduck')}`)
  expect(report.checks.some((c: { name: string }) => c.name === 'node')).toBe(false)
  expect(report.hosts.every((h: { registered: boolean }) => h.registered)).toBe(true)
  expect(report.checks.find((c: { name: string }) => c.name === 'skills').detail).toBe(`${SKILLS.length} installed (version ${PACKAGE_VERSION})`)

  rmSync(join(box.home, 'skills', 'jobduck-apply', 'SKILL.md'))
  lines = []
  expect(runDoctor({ ...doctorBase() })).toBe(1)
  expect(lines.some((line) => line.startsWith('FAIL skills: missing jobduck-apply'))).toBe(true)
})

test('a re-run of init keeps an edited old one-line pointer for the agent merge, removes the shipped old flat skill files and keeps edited ones', async () => {
  fixtures()
  const claudeSkill = join(box.workspace, '.claude', 'skills', 'jobduck-cv', 'SKILL.md')
  const codexSkill = join(box.workspace, '.agents', 'skills', 'jobduck-cv', 'SKILL.md')
  const oldPointer = '---\nname: jobduck-cv\ndescription: "old"\nmodel: opus\n---\n\nRead and follow `.jobduck/skills/cv.md`.\n'
  for (const path of [claudeSkill, codexSkill]) {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, oldPointer)
  }
  mkdirSync(join(box.home, 'skills'), { recursive: true })
  for (const name of SKILLS) writeFileSync(join(box.home, 'skills', `${name}.md`), 'old flat skill\n')
  copyFileSync(join(import.meta.dir, 'fixtures', 'build-5bbdae1', 'home', 'skills', 'cv.md'), join(box.home, 'skills', 'cv.md'))

  expect(await runInit({ ...base(), hosts: ['claude', 'codex'], yes: true })).toBe(0)
  for (const path of [claudeSkill, codexSkill]) expect(readFileSync(path, 'utf8')).toBe(oldPointer)
  const merges = pendingMerges(box.home)
  expect(merges.map((merge) => merge.path).sort()).toEqual([codexSkill, claudeSkill].sort())
  expect(merges.every((merge) => merge.base === null)).toBe(true)
  const shipped = readFileSync(join(import.meta.dir, '..', 'prompts', 'skills', 'jobduck-cv', 'SKILL.md'), 'utf8')
  expect(readFileSync(merges.find((merge) => merge.path === codexSkill)!.new, 'utf8')).toBe(shipped)
  const claude = readFileSync(merges.find((merge) => merge.path === claudeSkill)!.new, 'utf8')
  expect(claude).toContain('model: opus\neffort: high\n---\n')
  expect(claude).toEndWith(shipped.slice(shipped.indexOf('\n---\n')))
  expect(lines).toContain('kept your edits to 2 installed files; your agent merges this build\'s changes into them at its next session start')
  for (const name of SKILLS) {
    expect([name, existsSync(join(box.home, 'skills', `${name}.md`))]).toEqual([name, name !== 'cv'])
    expect(readFileSync(join(box.home, 'skills', `jobduck-${name}`, 'SKILL.md'), 'utf8'))
      .toBe(readFileSync(join(import.meta.dir, '..', 'prompts', 'skills', `jobduck-${name}`, 'SKILL.md'), 'utf8'))
  }
})

test('init with JOBDUCK_HOME at ~/.jobduck replaces every unedited v0.1.x pointer with no merge and keeps an edited one queued', async () => {
  fixtures()
  const fixture = join(import.meta.dir, 'fixtures', 'build-0.1.1')
  const home = join(box.userHome, '.jobduck')
  process.env.JOBDUCK_HOME = home
  cpSync(join(fixture, 'home'), home, { recursive: true })
  for (const dir of ['claude', 'agents']) cpSync(join(fixture, dir), join(box.workspace, `.${dir}`), { recursive: true })
  const pointers = ['cv', 'setup'].flatMap((skill) => ['.claude', '.agents'].map((dir) => join(box.workspace, dir, 'skills', `jobduck-${skill}`, 'SKILL.md')))
  const edited = pointers[0]!
  const mine = `${readFileSync(edited, 'utf8')}\nMy own rule.\n`
  writeFileSync(edited, mine)

  expect(await runInit({ ...base(), hosts: ['claude', 'codex'], yes: true })).toBe(0)
  expect(readFileSync(edited, 'utf8')).toBe(mine)
  expect(pendingMerges(home).map((merge) => [merge.path, merge.base])).toEqual([[edited, null]])
  for (const pointer of pointers.slice(1)) expect(readFileSync(pointer, 'utf8')).not.toContain('~/.jobduck/skills/')
  for (const name of ['cv', 'setup']) expect([name, existsSync(join(home, 'skills', `${name}.md`))]).toEqual([name, false])
})

const installFirstBuildAgentsMd = (edit: (text: string) => string = (text) => text) => {
  const legacy = edit(readFileSync(join(import.meta.dir, 'fixtures', 'build-0.1.1', 'AGENTS.md'), 'utf8'))
  writeFileSync(join(box.workspace, 'AGENTS.md'), legacy)
  return legacy
}

test('init with JOBDUCK_HOME at ~/.jobduck replaces a v0.1.x AGENTS.md with the Job Duck block alone', async () => {
  fixtures()
  process.env.JOBDUCK_HOME = join(box.userHome, '.jobduck')
  installFirstBuildAgentsMd()

  expect(await runInit({ ...base(), hosts: ['claude', 'codex'], yes: true })).toBe(0)
  const agents = readFileSync(join(box.workspace, 'AGENTS.md'), 'utf8')
  expect(agents).toBe(mergeAgentsMd(null, '~/.jobduck'))
  expect(agents).not.toContain(LEGACY_SETTINGS_FILE)
  expect(agents).not.toContain('profile.md')
})

test('init with JOBDUCK_HOME at ~/.jobduck keeps the user text of an edited v0.1.x AGENTS.md above the Job Duck block', async () => {
  fixtures()
  process.env.JOBDUCK_HOME = join(box.userHome, '.jobduck')
  const legacy = installFirstBuildAgentsMd((text) => `${text}\nMy own rule.\n`)

  expect(await runInit({ ...base(), hosts: ['claude', 'codex'], yes: true })).toBe(0)
  expect(readFileSync(join(box.workspace, 'AGENTS.md'), 'utf8')).toBe(`${legacy.replace(/\n*$/, '')}\n\n${mergeAgentsMd(null, '~/.jobduck')}`)
})

test('init on an existing home keeps settings.toml and jobduck.db byte for byte', async () => {
  expect(await runInit({ ...base(), hosts: ['claude'], yes: true })).toBe(0)
  const settings = settingsPath(box.home)
  writeFileSync(settings, `${readFileSync(settings, 'utf8').replace(/^cv = false$/m, 'cv = true')}\n# kept by the user\n`)
  const db = openDb(dbPath(box.home))
  writeProfileFields(db, { fields: { name: '<your name>', target_titles: ['Engineer'] } })
  closeWithoutWalFiles(db, box.home)
  const before = { settings: readFileSync(settings), db: readFileSync(dbPath(box.home)) }

  expect(await runInit({ ...base(), hosts: ['claude'], yes: true })).toBe(0)
  expect(readFileSync(settings).equals(before.settings)).toBe(true)
  expect(readFileSync(dbPath(box.home)).equals(before.db)).toBe(true)
})

test('init creates documents/transcript and documents/portfolio, and a re-run adds them to an existing workspace', async () => {
  expect(await runInit({ ...base(), hosts: ['claude'], yes: true })).toBe(0)
  for (const folder of ['documents/transcript', 'documents/portfolio']) expect(statSync(join(box.workspace, folder)).isDirectory()).toBe(true)

  rmSync(join(box.workspace, 'documents'), { recursive: true })
  lines = []
  expect(await runInit({ ...base(), hosts: ['claude'], yes: true })).toBe(0)
  expect(lines).toContain('created documents/portfolio/, documents/transcript/')
  for (const folder of ['documents/transcript', 'documents/portfolio']) expect(statSync(join(box.workspace, folder)).isDirectory()).toBe(true)
})

test('doctor lists what is left for each registered host under For you to do, after the host lines', async () => {
  process.env.JOBDUCK_HOME = join(box.workspace, '.jobduck')
  expect(await runInit({ ...base(), hosts: ['claude', 'codex'], yes: true })).toBe(0)
  expect(lines).toContain(CODEX_TRUST_NOTE)
  expect(lines).not.toContain(BROWSER_SITE_PERMISSION_STEP)

  lines = []
  expect(runDoctor({ ...doctorBase() })).toBe(0)
  const heading = lines.indexOf(TODO_HEADING)
  const hostLines = lines.filter((line) => line.startsWith('     host '))
  expect(hostLines).toHaveLength(allAdapters().length)
  expect(heading).toBeGreaterThan(lines.lastIndexOf(hostLines.at(-1)!))
  expect(lines.slice(heading + 1)).toEqual([
    `     - ${claudeCode.label}: ${BROWSER_SITE_PERMISSION_STEP}`,
    `     - ${codex.label}: ${CODEX_TRUST_NOTE}`,
  ])

  lines = []
  expect(runDoctor({ ...doctorBase(), json: true })).toBe(0)
  const todo = Object.fromEntries(JSON.parse(lines.join('\n')).hosts.map((host: { id: string; todo: string[] }) => [host.id, host.todo]))
  expect(todo).toEqual({ [claudeCode.id]: [BROWSER_SITE_PERMISSION_STEP], [codex.id]: [CODEX_TRUST_NOTE], [gemini.id]: [] })
})

test('doctor prints no For you to do heading when no host is registered', () => {
  expect(runDoctor({ ...doctorBase() })).toBe(0)
  expect(lines).not.toContain(TODO_HEADING)
})

test('doctor on a fresh home reports skills as not installed without failing', () => {
  expect(runDoctor({ ...doctorBase() })).toBe(0)
  expect(lines).toContain('ok   skills: 0 installed (run jobduck init to install)')
})

test('doctor fails when settings.toml is not valid TOML', async () => {
  expect(runDoctor({ ...doctorBase() })).toBe(0)
  writeFileSync(join(box.home, 'settings.toml'), '[modules\nteleport = true\n')
  lines = []
  expect(runDoctor({ ...doctorBase() })).toBe(1)
  expect(lines.some((line) => line.startsWith('FAIL settings.toml'))).toBe(true)
})

test('doctor fails the path check when jobduck is not on PATH', () => {
  expect(runDoctor({ ...base() })).toBe(1)
  expect(lines).toContain('FAIL path: not on PATH; hosts start the MCP server with `jobduck mcp`')
  expect(lines.some((line) => line.startsWith('ok   runtime: jobduck '))).toBe(true)
})

function launcher() {
  const calls: Array<{ view: string; workspace: string; home: string }> = []
  const launch = async (options: { view: string; workspace: string; home: string }) => {
    calls.push(options)
    return 'http://127.0.0.1:4848/#welcome'
  }
  return { calls, launch }
}

test('init on a TTY opens the setup wizard in the background dashboard', async () => {
  const { calls, launch } = launcher()
  expect(await runInit({ ...base(), hosts: ['codex'], yes: true, isTTY: true, launchDashboard: launch })).toBe(0)
  expect(calls).toEqual([{ view: 'welcome', workspace: box.workspace, home: box.home }])
  expect(lines).toContain('Finish setup in your browser: http://127.0.0.1:4848/#welcome')
  expect(lines.some((line) => line.includes('set up Job Duck'))).toBe(false)
})

test('init does not launch the dashboard with --no-dashboard or on a non-TTY', async () => {
  const { calls, launch } = launcher()
  expect(await runInit({ ...base(), hosts: ['codex'], yes: true, isTTY: true, dashboard: false, launchDashboard: launch })).toBe(0)
  expect(await runInit({ ...base(), hosts: ['codex'], yes: true, isTTY: false, launchDashboard: launch })).toBe(0)
  expect(calls).toEqual([])
  expect(lines.filter((line) => line.startsWith('Finish setup in your browser: jobduck dashboard --background --view welcome')))
    .toHaveLength(2)
})

test('init falls back to printing the command when the dashboard cannot start', async () => {
  const launch = async () => { throw new Error('the dashboard did not start within 5s') }
  expect(await runInit({ ...base(), hosts: ['codex'], yes: true, isTTY: true, launchDashboard: launch })).toBe(0)
  expect(lines).toContain('Could not start the dashboard: the dashboard did not start within 5s')
  expect(lines.some((line) => line.startsWith('Finish setup in your browser: jobduck dashboard --background'))).toBe(true)
})

function stampSkills(version: string) {
  installSkills(box.home)
  writeFileSync(join(box.home, 'skills', '.version'), `${version}\n`)
}

test('doctor warns when the installed skills are from another version', () => {
  stampSkills('0.0.1')
  expect(runDoctor({ ...doctorBase() })).toBe(0)
  const warning = lines.find((line) => line.startsWith('warn skills: '))
  expect(warning).toBe(`warn skills: version 0.0.1 installed, jobduck is ${PACKAGE_VERSION}; ${INIT_HINT}`)
  expect(lines.some((line) => line.startsWith('ok   skills'))).toBe(false)
})

const INIT_HINT = 'run jobduck init to update the files you did not edit; it keeps edited ones and queues them for your agent to merge'

test('doctor does not report ok skills while a home copy differs from this build or a merge is pending', () => {
  stampSkills(PACKAGE_VERSION)
  const skill = homeSkillTexts(box.home)[0]!
  writeFileSync(skill.path, 'my own version\n')
  expect(runDoctor({ ...doctorBase() })).toBe(0)
  expect(lines).toContain(`warn skills: ${SKILLS.length} installed (version ${PACKAGE_VERSION}); 1 home skill file(s) differ from this build; ${INIT_HINT}`)

  lines.length = 0
  installSkills(box.home)
  expect(readFileSync(join(box.home, 'skills', '.version'), 'utf8').trim()).toBe(PACKAGE_VERSION)
  expect(runDoctor({ ...doctorBase() })).toBe(0)
  expect(lines).toContain(`warn skills: ${SKILLS.length} installed (version ${PACKAGE_VERSION}); 1 edited file(s) wait for your agent to merge this build's changes`)
  expect(lines.some((line) => line.startsWith('ok   skills'))).toBe(false)
})

test('doctor reports a flat skill file from an older build that the user edited', () => {
  stampSkills(PACKAGE_VERSION)
  const flat = join(box.home, 'skills', 'cv.md')
  writeFileSync(flat, 'my own flat skill\n')
  expect(runDoctor({ ...doctorBase() })).toBe(0)
  const warning = lines.find((line) => line.startsWith('warn skills: '))
  expect(warning).toContain(`1 old flat skill file(s) kept because you edited them: ${flat}; `)
})

test('init counts only the skills it wrote and names the ones it kept', async () => {
  fixtures()
  expect(await runInit({ ...base(), hosts: ['codex'], yes: true })).toBe(0)
  const installed = lines.find((line) => line.startsWith('installed '))!
  const dir = installed.slice(installed.indexOf(' to ') + ' to '.length)
  expect(installed).toBe(`installed ${SKILLS.length} skills to ${dir}`)

  const [apply, augment] = homeSkillTexts(box.home)
  writeFileSync(apply!.path, 'my own version\n')
  rmSync(augment!.path)
  lines = []
  expect(await runInit({ ...base(), hosts: ['codex'], yes: true })).toBe(0)
  expect(lines).toContain(`installed 1 skill to ${dir}`)
  expect(lines).toContain(`kept your edits to 1 skill in ${dir}: jobduck-apply`)
})

test('the skill install lines say when nothing was written', () => {
  expect(skillInstallLines([], [], 'skills')).toEqual(['skills in skills are up to date'])
  expect(skillInstallLines(['jobduck-cv', 'jobduck-find'], ['jobduck-apply', 'jobduck-track'], 'skills'))
    .toEqual(['installed 2 skills to skills', 'kept your edits to 2 skills in skills: jobduck-apply, jobduck-track'])
})

const asOlderBuild = (files: ManagedText[]) => files.map((file) => ({ ...file, text: `older build of ${file.path}\n`, render: undefined }))

test('the cli brings the home skills, unmodified host copies and the AGENTS.md block up to this build before a command', async () => {
  fixtures()
  expect(await runInit({ ...base(), hosts: ['claude', 'codex'], yes: true })).toBe(0)
  const ctx = { workspace: box.workspace, home: box.home, userHome: box.userHome, dryRun: false }
  const hostFiles = [...claudeCode.install.managedFiles(ctx), ...codex.install.managedFiles(ctx)]
    .filter((file, index, all) => all.findIndex((other) => other.path === file.path) === index)
  const agentsMd = join(box.workspace, 'AGENTS.md')
  const current = hostFiles.filter((file) => file.region === 'file').map((file) => [file.path, file.text] as const)
  for (const file of hostFiles.filter((each) => each.region === 'file')) rmSync(file.path)
  rmSync(agentsMd)
  syncManaged(box.home, [...asOlderBuild(homeSkillTexts(box.home)), ...asOlderBuild(hostFiles.filter((file) => file.region === 'file'))], { dryRun: false })
  writeFileSync(agentsMd, '# Mine\n\n<!-- jobduck:start -->\nolder block\n<!-- jobduck:end -->\n\n## After\n')
  syncManaged(box.home, [{ path: agentsMd, text: '<!-- jobduck:start -->\nolder block\n<!-- jobduck:end -->', region: 'agents-block' }], { dryRun: false })
  writeFileSync(join(box.home, 'skills', '.version'), '0.0.1\n')

  const result = spawnSync('bun', [join(import.meta.dir, '..', 'src', 'cli', 'index.ts'), 'doctor', '--json'], {
    cwd: box.workspace,
    env: { ...process.env, JOBDUCK_HOME: box.home, HOME: box.userHome },
    encoding: 'utf8',
  })
  expect(result.stderr).toBe('')
  expect(readFileSync(join(box.home, 'skills', '.version'), 'utf8').trim()).toBe(PACKAGE_VERSION)
  for (const file of homeSkillTexts(box.home)) expect(readFileSync(file.path, 'utf8')).toBe(file.text)
  for (const [path, text] of current) expect(readFileSync(path, 'utf8')).toBe(text)
  const block = hostFiles.find((file) => file.path === agentsMd)!.text
  expect(readFileSync(agentsMd, 'utf8')).toBe(`# Mine\n\n${block}\n\n## After\n`)
  expect(pendingMerges(box.home)).toEqual([])
  const report = JSON.parse(result.stdout)
  expect(report.checks.find((c: { name: string }) => c.name === 'skills').detail).toBe(`${SKILLS.length} installed (version ${PACKAGE_VERSION})`)
}, 20_000)

test('the cli keeps an edited skill copy and queues it for the agent merge', async () => {
  fixtures()
  expect(await runInit({ ...base(), hosts: ['claude'], yes: true })).toBe(0)
  const ctx = { workspace: box.workspace, home: box.home, userHome: box.userHome, dryRun: false }
  const skill = claudeCode.install.managedFiles(ctx).find((file) => file.path.endsWith(join('jobduck-find', 'SKILL.md')))!
  syncManaged(box.home, [{ ...skill, text: 'older build\n' }], { dryRun: false })
  writeFileSync(skill.path, 'older build\nmy edge case\n')

  const result = spawnSync('bun', [join(import.meta.dir, '..', 'src', 'cli', 'index.ts'), 'doctor'], {
    cwd: box.workspace,
    env: { ...process.env, JOBDUCK_HOME: box.home, HOME: box.userHome },
    encoding: 'utf8',
  })
  expect(result.stderr).toBe('')
  expect(readFileSync(skill.path, 'utf8')).toBe('older build\nmy edge case\n')
  const [merge] = pendingMerges(box.home)
  expect(merge!.path).toBe(skill.path)
  expect(readFileSync(merge!.base!, 'utf8')).toBe('older build\n')
  expect(readFileSync(merge!.new, 'utf8')).toBe(skill.text)
  expect(result.stdout).toContain(`warn skill merges: 1 waiting for your agent: ${skill.path}`)
  expect(result.stdout).toContain(`warn skills: ${SKILLS.length} installed (version ${PACKAGE_VERSION}); 1 edited file(s) wait for your agent to merge this build's changes`)
}, 20_000)

test('the cli leaves a missing home alone', () => {
  const result = spawnSync('bun', [join(import.meta.dir, '..', 'src', 'cli', 'index.ts'), '--version'], {
    cwd: box.workspace,
    env: { ...process.env, JOBDUCK_HOME: box.home, HOME: box.userHome },
    encoding: 'utf8',
  })
  expect(result.stdout.trim()).toBe(PACKAGE_VERSION)
  expect(existsSync(box.home)).toBe(false)
}, 20_000)

test('dashboard --help lists every view', () => {
  const result = spawnSync('bun', [join(import.meta.dir, '..', 'src', 'cli', 'index.ts'), 'dashboard', '--help'], {
    cwd: box.workspace,
    env: { ...process.env, JOBDUCK_HOME: box.home, HOME: box.userHome },
    encoding: 'utf8',
  })
  expect(result.stdout).toContain('facts')
  expect(result.stdout.replace(/\s+/g, ' ')).toContain(`open on a tab: ${DASHBOARD_VIEWS.join(', ')}`)
}, 20_000)

test('the cli has no sync command', () => {
  const run = (...args: string[]) => spawnSync('bun', [join(import.meta.dir, '..', 'src', 'cli', 'index.ts'), ...args], {
    cwd: box.workspace,
    env: { ...process.env, JOBDUCK_HOME: box.home, HOME: box.userHome },
    encoding: 'utf8',
  })
  expect(run('--help').stdout).not.toMatch(/^\s+sync\b/m)
  const sync = run('sync')
  expect(sync.status).not.toBe(0)
  expect(sync.stderr).toContain("unknown command 'sync'")
}, 20_000)
