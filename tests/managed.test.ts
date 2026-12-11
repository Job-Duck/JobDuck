import { afterEach, beforeEach, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { type Sandbox, sandbox } from './helpers'
import { agentsBlockText } from '../src/adapters/common/agents-file'
import { applyInstall, refreshInstalledFiles } from '../src/adapters/common/managed'
import { sha256Hex } from '../src/engine/common/files'
import {
  MANAGED_DIR, type ManagedText, managedTextPath, markMerged, pendingMerges, recordManagedWorkspace, syncManaged,
} from '../src/engine/common/managed'
import type { HostAdapter, HostContext } from '../src/adapters/host-adapter'
import { claudeCode } from '../src/adapters/claude-code'
import { codex } from '../src/adapters/codex'
import {
  HOME_DIR, editedLegacySkillFiles, homeSkillTexts, installHomeSkills, installableSkillFiles, skillNames,
} from '../src/engine/common/paths'
import { SHIPPED_TEXTS_SOURCE, shippedSkillKey, wasShipped } from '../src/engine/common/shipped'

let box: Sandbox
let ctx: HostContext
let path: string

beforeEach(() => {
  box = sandbox()
  ctx = { workspace: box.workspace, home: box.home, userHome: box.userHome, dryRun: false }
  path = join(box.workspace, '.claude', 'skills', 'jobduck-cv', 'SKILL.md')
})
afterEach(() => box.cleanup())

const skill = (text: string): ManagedText => ({ path, text, region: 'file' })
const sync = (files: ManagedText[], dryRun = false) => syncManaged(box.home, files, { dryRun }).map((outcome) => outcome.action)
const manifest = () => JSON.parse(readFileSync(join(box.home, MANAGED_DIR, 'manifest.json'), 'utf8'))

test('a missing file is written and recorded with the SHA-256 of the exact text, kept privately under the home', () => {
  expect(sync([skill('v1\n')])).toEqual(['write'])
  expect(readFileSync(path, 'utf8')).toBe('v1\n')
  expect(manifest().files[path]).toEqual({ region: 'file', sha256: sha256Hex('v1\n'), base: sha256Hex('v1\n') })
  expect(readFileSync(managedTextPath(box.home, sha256Hex('v1\n')), 'utf8')).toBe('v1\n')
  expect(statSync(join(box.home, MANAGED_DIR)).mode & 0o777).toBe(0o700)
  expect(statSync(join(box.home, MANAGED_DIR, 'manifest.json')).mode & 0o777).toBe(0o600)
  expect(sync([skill('v1\n')])).toEqual(['none'])
})

test('an unmodified file is replaced by the new build and the old base text is pruned', () => {
  sync([skill('v1\n')])
  expect(sync([skill('v2\n')])).toEqual(['write'])
  expect(readFileSync(path, 'utf8')).toBe('v2\n')
  expect(existsSync(managedTextPath(box.home, sha256Hex('v1\n')))).toBe(false)
  expect(pendingMerges(box.home)).toEqual([])
})

test('a dry run plans without writing the file or the manifest', () => {
  expect(sync([skill('v1\n')], true)).toEqual(['write'])
  expect(existsSync(path)).toBe(false)
  expect(existsSync(join(box.home, MANAGED_DIR))).toBe(false)
})

test('an edited file is kept and queued with base, current and new; queuing again is a no-op', () => {
  sync([skill('v1\n')])
  writeFileSync(path, 'v1\nmine\n')
  expect(sync([skill('v2\n')])).toEqual(['merge'])
  expect(readFileSync(path, 'utf8')).toBe('v1\nmine\n')
  const [merge] = pendingMerges(box.home)
  expect(merge).toEqual({
    path, region: 'file', base: managedTextPath(box.home, sha256Hex('v1\n')), current: path, new: managedTextPath(box.home, sha256Hex('v2\n')),
  })
  expect(readFileSync(merge!.base!, 'utf8')).toBe('v1\n')
  expect(readFileSync(merge!.new, 'utf8')).toBe('v2\n')
  expect(sync([skill('v2\n')])).toEqual(['none'])
})

test('a merged file is neither overwritten nor queued again until a later build changes the text', () => {
  sync([skill('v1\n')])
  writeFileSync(path, 'v1\nmine\n')
  sync([skill('v2\n')])
  writeFileSync(path, 'v2\nmine\n')
  expect(markMerged(box.home, path)).toEqual({ path, sha256: sha256Hex('v2\nmine\n') })
  expect(pendingMerges(box.home)).toEqual([])
  expect(sync([skill('v2\n')])).toEqual(['none'])
  expect(readFileSync(path, 'utf8')).toBe('v2\nmine\n')

  expect(sync([skill('v3\n')])).toEqual(['merge'])
  expect(readFileSync(path, 'utf8')).toBe('v2\nmine\n')
  expect(readFileSync(pendingMerges(box.home)[0]!.base!, 'utf8')).toBe('v2\n')
})

test('a file the user brought to the new text is recorded and leaves the queue', () => {
  sync([skill('v1\n')])
  writeFileSync(path, 'v1\nmine\n')
  sync([skill('v2\n')])
  writeFileSync(path, 'v2\n')
  expect(sync([skill('v2\n')])).toEqual(['record'])
  expect(pendingMerges(box.home)).toEqual([])
  expect(sync([skill('v3\n')])).toEqual(['write'])
})

test('without a manifest a file equal to the new text is unmodified and any other file merges against an unknown base', () => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, 'v2\n')
  const other = join(box.workspace, '.agents', 'skills', 'jobduck-cv', 'SKILL.md')
  mkdirSync(join(other, '..'), { recursive: true })
  writeFileSync(other, 'older build\n')
  expect(sync([skill('v2\n'), { path: other, text: 'v2\n', region: 'file' }])).toEqual(['record', 'merge'])
  expect(readFileSync(other, 'utf8')).toBe('older build\n')
  expect(pendingMerges(box.home)).toEqual([{ path: other, region: 'file', base: null, current: other, new: managedTextPath(box.home, sha256Hex('v2\n')) }])
})

test('markMerged refuses a path with no pending merge and a block that was removed', () => {
  expect(() => markMerged(box.home, path)).toThrow('no merge is pending')
  const agents = join(box.workspace, 'AGENTS.md')
  writeFileSync(agents, '<!-- jobduck:start -->\nold\n<!-- jobduck:end -->\n')
  syncManaged(box.home, [{ path: agents, text: '<!-- jobduck:start -->\nold\n<!-- jobduck:end -->', region: 'agents-block' }], { dryRun: false })
  writeFileSync(agents, '<!-- jobduck:start -->\nold, mine\n<!-- jobduck:end -->\n')
  syncManaged(box.home, [{ path: agents, text: '<!-- jobduck:start -->\nnew\n<!-- jobduck:end -->', region: 'agents-block' }], { dryRun: false })
  writeFileSync(agents, '# no block\n')
  expect(() => markMerged(box.home, agents)).toThrow('has no Job Duck block')
})

test('the AGENTS.md block is managed alone: text outside it is never changed, an edited block is queued', () => {
  const agents = join(box.workspace, 'AGENTS.md')
  const block = agentsBlockText(ctx)
  writeFileSync(agents, '# Mine\n\n<!-- jobduck:start -->\nolder block\n<!-- jobduck:end -->\n\n## After\n')
  const older = { ...block, text: '<!-- jobduck:start -->\nolder block\n<!-- jobduck:end -->' }
  expect(sync([older])).toEqual(['record'])

  writeFileSync(agents, '# Mine, edited\n\n<!-- jobduck:start -->\nolder block\n<!-- jobduck:end -->\n\n## After, edited\n')
  expect(sync([block])).toEqual(['write'])
  expect(readFileSync(agents, 'utf8')).toBe(`# Mine, edited\n\n${block.text}\n\n## After, edited\n`)

  const edited = `# Mine, edited\n\n${block.text.replace('## Rules', '## Rules\n\n- my rule')}\n\n## After, edited\n`
  writeFileSync(agents, edited)
  expect(sync([{ ...block, text: `${block.text.replace('# Job Duck workspace', '# Job Duck workspace, v2')}` }])).toEqual(['merge'])
  expect(readFileSync(agents, 'utf8')).toBe(edited)
  expect(pendingMerges(box.home)[0]).toMatchObject({ path: agents, region: 'agents-block' })
})

test('applyInstall reports writes as changes, a queued merge as a pending merge, and skips an unchanged file', () => {
  sync([skill('v1\n')])
  writeFileSync(path, 'mine\n')
  const fresh = join(box.workspace, '.claude', 'skills', 'jobduck-find', 'SKILL.md')
  const changes = applyInstall({ ...ctx, dryRun: true }, [skill('v2\n'), { path: fresh, text: 'find\n', region: 'file' }, null])
  expect(changes.map((change) => [change.path, change.pendingMerge === true, change.after])).toEqual([[path, true, 'v2\n'], [fresh, false, 'find\n']])
  expect(existsSync(fresh)).toBe(false)
  expect(readdirSync(join(box.home, MANAGED_DIR, 'texts'))).toHaveLength(1)
})

test('a refresh of the same build skips when nothing is missing and writes a deleted host skill copy again', () => {
  mkdirSync(box.home, { recursive: true })
  recordManagedWorkspace(box.home, box.workspace)
  const host = { install: { isRegistered: () => true, managedFiles: () => [skill('v1\n')] } } as unknown as HostAdapter
  const refresh = () => refreshInstalledFiles(box.home, [host], { userHome: box.userHome, pathEnv: '' })

  expect(refresh()).toBe(true)
  expect(readFileSync(path, 'utf8')).toBe('v1\n')
  expect(refresh()).toBe(false)

  rmSync(path)
  expect(refresh()).toBe(true)
  expect(readFileSync(path, 'utf8')).toBe('v1\n')
  expect(manifest().files[path]).toMatchObject({ sha256: sha256Hex('v1\n') })
  expect(refresh()).toBe(false)

  const homeSkill = homeSkillTexts(box.home)[0]!
  rmSync(homeSkill.path)
  expect(refresh()).toBe(true)
  expect(readFileSync(homeSkill.path, 'utf8')).toBe(homeSkill.text)
})

const OLDER_BUILD = join(import.meta.dir, 'fixtures', 'build-36d05ed')
/** Real texts init wrote in build 5bbdae1, before the skill folders: host pointers to flat home skill files. */
const POINTER_BUILD = join(import.meta.dir, 'fixtures', 'build-5bbdae1')

/** Writes the fixture, real texts init wrote in an older build (before the manifest), into a workspace with its own home. */
function installOlderBuild(fixture = OLDER_BUILD, home = join(box.workspace, HOME_DIR)): { ctx: HostContext; files: ManagedText[]; written: string[] } {
  const targets: Record<string, string> = {
    home,
    claude: join(box.workspace, '.claude'),
    agents: join(box.workspace, '.agents'),
    'AGENTS.md': join(box.workspace, 'AGENTS.md'),
  }
  for (const [source, target] of Object.entries(targets)) cpSync(join(fixture, source), target, { recursive: true })
  const written = readdirSync(fixture, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => {
    const [top, ...rest] = relative(fixture, join(entry.parentPath, entry.name)).split(sep)
    return join(targets[top!]!, ...rest)
  })
  const older: HostContext = { workspace: box.workspace, home, userHome: box.userHome, dryRun: false }
  const hostFiles = [...claudeCode.install.managedFiles(older), ...codex.install.managedFiles(older)]
  const files = [...homeSkillTexts(home), ...hostFiles.filter((file, index) => hostFiles.findIndex((other) => other.path === file.path) === index)]
  return { ctx: older, files, written }
}

test('a workspace an older build installed has every unedited file replaced and nothing queued', () => {
  const { ctx: older, files, written } = installOlderBuild()
  const agents = join(box.workspace, 'AGENTS.md')
  const before = new Map(written.map((file) => [file, readFileSync(file, 'utf8')]))
  const outcomes = new Map(syncManaged(older.home, files, { dryRun: false }).map((outcome) => [outcome.file.path, outcome.action]))

  const replaced = written.filter((file) => readFileSync(file, 'utf8') !== before.get(file))
  const cvSkills = [older.home, join(box.workspace, '.claude'), join(box.workspace, '.agents')].map((dir) => join(dir, 'skills', 'jobduck-cv', 'SKILL.md'))
  expect(replaced).toEqual(expect.arrayContaining([agents, ...cvSkills]))
  for (const file of written) expect([file, outcomes.get(file)]).toEqual([file, replaced.includes(file) ? 'write' : 'record'])
  for (const file of files.filter((each) => each.region === 'file')) expect(readFileSync(file.path, 'utf8')).toBe(file.text)
  expect(readFileSync(agents, 'utf8')).toContain(agentsBlockText(older).text)
  expect(pendingMerges(older.home)).toEqual([])
})

test('in a workspace an older build installed, a file the user edited is kept and queued while the rest are replaced', () => {
  const { ctx: older, files, written } = installOlderBuild()
  const edited = join(box.workspace, '.claude', 'skills', 'jobduck-cv', 'SKILL.md')
  const mine = `${readFileSync(edited, 'utf8')}\nMy own rule.\n`
  writeFileSync(edited, mine)
  const outcomes = new Map(syncManaged(older.home, files, { dryRun: false }).map((outcome) => [outcome.file.path, outcome.action]))

  expect(outcomes.get(edited)).toBe('merge')
  expect(readFileSync(edited, 'utf8')).toBe(mine)
  expect(pendingMerges(older.home).map((merge) => [merge.path, merge.base])).toEqual([[edited, null]])
  for (const file of written.filter((each) => each !== edited)) expect(['write', 'record']).toContain(outcomes.get(file)!)
})

/** Updates a workspace an older build installed the way the refresh does: the home's skills, then the host files. */
function updateOlderBuild(older: HostContext, files: ManagedText[]): Map<string, string> {
  const home = homeSkillTexts(older.home).map((file) => file.path)
  installHomeSkills(older.home)
  const hostFiles = files.filter((file) => !home.includes(file.path))
  return new Map(syncManaged(older.home, hostFiles, { dryRun: false }).map((outcome) => [outcome.file.path, outcome.action]))
}

const hostPointers = () => ['cv', 'find'].flatMap((skill) => ['.claude', '.agents'].map((dir) => join(box.workspace, dir, 'skills', `jobduck-${skill}`, 'SKILL.md')))

test('a workspace a build before the skill folders installed has every unedited file replaced, nothing queued and no flat home skill left', () => {
  const { ctx: older, files, written } = installOlderBuild(POINTER_BUILD)
  const flat = written.filter((file) => file.startsWith(join(older.home, 'skills')))
  expect(flat).toHaveLength(2)
  const outcomes = updateOlderBuild(older, files)

  for (const pointer of hostPointers()) expect([pointer, outcomes.get(pointer)]).toEqual([pointer, 'write'])
  for (const file of files.filter((each) => each.region === 'file')) expect(readFileSync(file.path, 'utf8')).toBe(file.text)
  expect(readFileSync(join(box.workspace, 'AGENTS.md'), 'utf8')).toContain(agentsBlockText(older).text)
  for (const file of flat) expect([file, existsSync(file)]).toEqual([file, false])
  expect(editedLegacySkillFiles(older.home)).toEqual([])
  expect(pendingMerges(older.home)).toEqual([])
})

test('in a workspace a build before the skill folders installed, an edited pointer is kept and queued while the rest are replaced', () => {
  const { ctx: older, files } = installOlderBuild(POINTER_BUILD)
  const [edited, ...others] = hostPointers() as [string, ...string[]]
  const mine = `${readFileSync(edited, 'utf8')}\nMy own rule.\n`
  writeFileSync(edited, mine)
  const outcomes = updateOlderBuild(older, files)

  expect(outcomes.get(edited)).toBe('merge')
  expect(readFileSync(edited, 'utf8')).toBe(mine)
  expect(pendingMerges(older.home).map((merge) => [merge.path, merge.base])).toEqual([[edited, null]])
  for (const pointer of others) expect([pointer, outcomes.get(pointer)]).toEqual([pointer, 'write'])
})

test('a pointer from a build before the skill folders is shipped only under the home label its workspace gives it', () => {
  const { ctx: older } = installOlderBuild(POINTER_BUILD)
  const pointer = readFileSync(hostPointers()[0]!, 'utf8')
  const claudeSkill = claudeCode.install.managedFiles(older).find((file) => file.path === hostPointers()[0])!
  expect(claudeSkill.shipped!(pointer)).toBe(true)
  const elsewhere = claudeCode.install.managedFiles({ ...older, home: join(box.root, 'elsewhere', HOME_DIR) }).find((file) => file.path === hostPointers()[0])!
  expect(elsewhere.shipped!(pointer)).toBe(false)
  expect(claudeSkill.shipped!(pointer.replace('Read and follow', 'Read'))).toBe(false)
})

/** Real texts v0.1.1 (and v0.1.0, which wrote the same) installed: pointers naming `~/.jobduck` whatever the home. */
const FIRST_BUILD = join(import.meta.dir, 'fixtures', 'build-0.1.1')
const firstBuildPointers = () => ['cv', 'setup'].flatMap((skill) => ['.claude', '.agents'].map((dir) => join(box.workspace, dir, 'skills', `jobduck-${skill}`, 'SKILL.md')))

test('a workspace v0.1.x installed, its home kept at ~/.jobduck, has every unedited pointer replaced and nothing queued', () => {
  const { ctx: older, files, written } = installOlderBuild(FIRST_BUILD, join(box.userHome, HOME_DIR))
  const flat = written.filter((file) => file.startsWith(join(older.home, 'skills')))
  expect(flat).toHaveLength(2)
  const outcomes = updateOlderBuild(older, files)

  for (const pointer of firstBuildPointers()) expect([pointer, outcomes.get(pointer)]).toEqual([pointer, 'write'])
  for (const file of files.filter((each) => each.region === 'file')) expect(readFileSync(file.path, 'utf8')).toBe(file.text)
  for (const file of flat) expect([file, existsSync(file)]).toEqual([file, false])
  expect(pendingMerges(older.home)).toEqual([])
})

test('in a workspace v0.1.x installed, its home kept at ~/.jobduck, an edited pointer is kept and queued while the rest are replaced', () => {
  const { ctx: older, files } = installOlderBuild(FIRST_BUILD, join(box.userHome, HOME_DIR))
  const [edited, ...others] = firstBuildPointers() as [string, ...string[]]
  const mine = `${readFileSync(edited, 'utf8')}\nMy own rule.\n`
  writeFileSync(edited, mine)
  const outcomes = updateOlderBuild(older, files)

  expect(outcomes.get(edited)).toBe('merge')
  expect(readFileSync(edited, 'utf8')).toBe(mine)
  expect(pendingMerges(older.home).map((merge) => [merge.path, merge.base])).toEqual([[edited, null]])
  for (const pointer of others) expect([pointer, outcomes.get(pointer)]).toEqual([pointer, 'write'])
})

test('a flat home skill file the user edited is left in place, not queued, and reported', () => {
  const { ctx: older } = installOlderBuild(POINTER_BUILD)
  const [cv, find] = ['cv', 'find'].map((skill) => join(older.home, 'skills', `${skill}.md`)) as [string, string]
  writeFileSync(cv, `${readFileSync(cv, 'utf8')}\nMy own rule.\n`)
  const install = installHomeSkills(older.home)

  expect(existsSync(cv)).toBe(true)
  expect(existsSync(find)).toBe(false)
  expect(install.kept).toEqual([])
  expect(editedLegacySkillFiles(older.home)).toEqual([cv])
  expect(pendingMerges(older.home)).toEqual([])
})

test('the shipped-text data holds every managed text this build installs, for the home, each host and any home label', () => {
  const missing = `missing from ${SHIPPED_TEXTS_SOURCE}; run bun run shipped-texts`
  for (const name of skillNames()) {
    for (const [file, text] of installableSkillFiles(name)) expect([shippedSkillKey(name, file), wasShipped(shippedSkillKey(name, file), text)]).toEqual([shippedSkillKey(name, file), true])
  }
  const contexts = [ctx, { ...ctx, home: join(box.workspace, HOME_DIR) }]
  const hostFiles = contexts.flatMap((each) => [...claudeCode.install.managedFiles(each), ...codex.install.managedFiles(each)])
  const unshipped = [...homeSkillTexts(box.home), ...hostFiles].filter((file) => file.shipped?.(file.text) !== true).map((file) => file.path)
  expect(unshipped, missing).toEqual([])
})
