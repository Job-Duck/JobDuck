import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, sandbox } from './helpers'
import { agentsBlockText } from '../src/adapters/common/agents-file'
import { applyInstall, refreshInstalledFiles } from '../src/adapters/common/managed'
import { sha256Hex } from '../src/engine/common/files'
import {
  MANAGED_DIR, type ManagedText, managedTextPath, markMerged, pendingMerges, recordManagedWorkspace, syncManaged,
} from '../src/engine/common/managed'
import type { HostAdapter, HostContext } from '../src/adapters/host-adapter'
import { homeSkillTexts } from '../src/engine/common/paths'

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
