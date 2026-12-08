import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, migratedDb, sandbox, snapshot } from './helpers'
import { runUninstall } from '../src/cli/commands/uninstall'
import { allAdapters } from '../src/adapters/registry'
import type { HostContext } from '../src/adapters/host-adapter'
import { binaryIdentity } from '../src/engine/common/binary'
import { COPIES_DIR, DB_FILE, dashboardStatePath, ensureHome } from '../src/engine/common/paths'
import { dropStoreCopy } from '../src/engine/common/store-copy'
import { importsPath } from '../src/engine/onboarding/ledger'

let box: Sandbox
let bin: string
let lines: string[]
let errors: string[]

beforeEach(() => {
  box = sandbox()
  ensureHome(box.home)
  migratedDb(box.home).close()
  bin = join(box.root, 'bin')
  mkdirSync(bin)
  lines = []
  errors = []
})
afterEach(() => box.cleanup())

const identity = (name: string) => binaryIdentity(join(bin, name), {})

const hostContext = (name: string): HostContext =>
  ({ workspace: box.workspace, home: box.home, userHome: box.userHome, pathEnv: '', dryRun: false, binary: identity(name) })

function installBuild(name: string): string {
  const execPath = join(bin, name)
  writeFileSync(execPath, `${name} binary`, { mode: 0o755 })
  for (const adapter of allAdapters()) adapter.install.register(hostContext(name))
  return execPath
}

function uninstall(name: string, extra: Parameters<typeof runUninstall>[0] = {}) {
  return runUninstall({
    workspace: box.workspace, binary: identity(name), execPath: join(bin, name), platform: 'darwin', userHome: box.userHome, pathEnv: '',
    out: (line) => lines.push(line), err: (line) => errors.push(line), ...extra,
  })
}

function writeStoreCopy(suffix: string): string {
  const copy = join(box.home, COPIES_DIR, `${suffix}.db`)
  mkdirSync(join(box.home, COPIES_DIR), { recursive: true })
  for (const side of ['', '-wal', '-shm']) writeFileSync(`${copy}${side}`, 'copy')
  return copy
}

test('jobduck-feat-x uninstall removes its binary, its own tool-server entry and its store copy, and leaves jobduck alone', () => {
  const stablePath = installBuild('jobduck')
  const stableConfigs = allAdapters().map((adapter) => readFileSync(adapter.install.configPath(hostContext('jobduck')), 'utf8'))
  const branchPath = installBuild('jobduck-feat-x')
  const copy = writeStoreCopy('feat-x')
  const realStore = readFileSync(join(box.home, DB_FILE))

  expect(uninstall('jobduck-feat-x')).toBe(0)

  expect(errors).toEqual([])
  expect(existsSync(branchPath)).toBe(false)
  for (const side of ['', '-wal', '-shm']) expect(existsSync(`${copy}${side}`)).toBe(false)
  for (const adapter of allAdapters()) {
    expect(adapter.install.isRegistered(hostContext('jobduck-feat-x'))).toBe(false)
    expect(adapter.install.isRegistered(hostContext('jobduck'))).toBe(true)
  }
  expect(allAdapters().map((adapter) => readFileSync(adapter.install.configPath(hostContext('jobduck')), 'utf8'))).toEqual(stableConfigs)
  expect(readFileSync(join(box.home, DB_FILE))).toEqual(realStore)
  expect(existsSync(stablePath)).toBe(true)
  expect(lines).toContain(`removed ${branchPath}`)
  expect(lines).toContain(`removed the store copy ${copy}`)
})

test('jobduck-local uninstall works the same, and a second run finds nothing left to remove', () => {
  const localPath = installBuild('jobduck-local')
  writeStoreCopy('local')
  expect(uninstall('jobduck-local')).toBe(0)
  expect(existsSync(localPath)).toBe(false)
  const before = snapshot(box.root)
  lines.length = 0
  expect(uninstall('jobduck-local')).toBe(0)
  expect(snapshot(box.root)).toEqual(before)
  expect(lines).toContain(`no binary at ${localPath}`)
})

test.each(['jobduck', 'jobduck-rc', 'jobduck-dev'])('%s uninstall refuses, says why, and changes nothing', (name) => {
  installBuild(name)
  const before = snapshot(box.root)
  expect(uninstall(name)).toBe(1)
  expect(snapshot(box.root)).toEqual(before)
  expect(lines).toEqual([])
  expect(errors).toHaveLength(1)
  expect(errors[0]).toContain(`${name} uninstall refused`)
  expect(errors[0]).toContain('real store')
})

test('on Windows the running binary is moved aside to .old, since it cannot delete itself', () => {
  const branchPath = installBuild('jobduck-feat-x.exe')
  expect(uninstall('jobduck-feat-x', { execPath: branchPath, platform: 'win32' })).toBe(0)
  expect(existsSync(branchPath)).toBe(false)
  expect(existsSync(`${branchPath}.old`)).toBe(true)
  expect(lines.some((line) => line.includes(`delete ${branchPath}.old`))).toBe(true)
})

test('run from source under another executable, the executable is left in place', () => {
  installBuild('jobduck-feat-x')
  const runtime = join(bin, 'bun')
  writeFileSync(runtime, 'runtime')
  expect(uninstall('jobduck-feat-x', { execPath: runtime })).toBe(0)
  expect(existsSync(runtime)).toBe(true)
  expect(lines).toContain(`left ${runtime} in place: it is not the jobduck-feat-x binary`)
  expect(allAdapters().some((adapter) => adapter.install.isRegistered(hostContext('jobduck-feat-x')))).toBe(false)
})

function writeCopyState(name: string): string[] {
  const files = [importsPath(box.home, identity(name)), dashboardStatePath(box.home, identity(name))]
  for (const file of files) writeFileSync(file, '{}')
  return files
}

test('uninstall drops the copy\'s import ledger and dashboard record, and keeps the real store\'s', () => {
  installBuild('jobduck-feat-x')
  writeStoreCopy('feat-x')
  const copyState = writeCopyState('jobduck-feat-x')
  const realState = writeCopyState('jobduck')
  expect(uninstall('jobduck-feat-x')).toBe(0)
  for (const file of copyState) expect(existsSync(file)).toBe(false)
  for (const file of realState) expect(readFileSync(file, 'utf8')).toBe('{}')
})

test('dropping a store copy for a branch re-install drops its ledger and dashboard record too', () => {
  const copy = writeStoreCopy('feat-x')
  const copyState = writeCopyState('jobduck-feat-x')
  const realState = writeCopyState('jobduck')
  expect(dropStoreCopy(copy)).toBe(true)
  for (const file of [copy, ...copyState]) expect(existsSync(file)).toBe(false)
  for (const file of realState) expect(existsSync(file)).toBe(true)
})
