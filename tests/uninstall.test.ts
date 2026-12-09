import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, migratedDb, sandbox, snapshot } from './helpers'
import { runUninstall } from '../src/cli/commands/uninstall'
import { allAdapters } from '../src/adapters/registry'
import type { HostContext } from '../src/adapters/host-adapter'
import { binaryIdentity } from '../src/engine/common/binary'
import { DB_FILE, dashboardStatePath, ensureHome } from '../src/engine/common/paths'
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

function writeOldCopies(): string {
  const copies = join(box.home, 'copies')
  mkdirSync(copies, { recursive: true })
  for (const file of ['feat-x.db', 'feat-x.db-wal', 'local.db', 'local.imports.json']) writeFileSync(join(copies, file), 'copy')
  return copies
}

function storeFiles(): string[] {
  const files = [importsPath(box.home), dashboardStatePath(box.home)]
  for (const file of files) writeFileSync(file, '{}')
  return [join(box.home, DB_FILE), ...files]
}

test('jobduck-feat-x uninstall removes its binary and its own tool-server entry, and leaves jobduck and every store file alone', () => {
  const stablePath = installBuild('jobduck')
  const stableConfigs = allAdapters().map((adapter) => readFileSync(adapter.install.configPath(hostContext('jobduck')), 'utf8'))
  const branchPath = installBuild('jobduck-feat-x')
  const kept = storeFiles()
  const copies = writeOldCopies()
  const store = snapshot(box.home)

  expect(uninstall('jobduck-feat-x')).toBe(0)

  expect(errors).toEqual([])
  expect(existsSync(branchPath)).toBe(false)
  for (const adapter of allAdapters()) {
    expect(adapter.install.isRegistered(hostContext('jobduck-feat-x'))).toBe(false)
    expect(adapter.install.isRegistered(hostContext('jobduck'))).toBe(true)
  }
  expect(allAdapters().map((adapter) => readFileSync(adapter.install.configPath(hostContext('jobduck')), 'utf8'))).toEqual(stableConfigs)
  expect(snapshot(box.home)).toEqual(store)
  for (const file of kept) expect(existsSync(file)).toBe(true)
  expect(existsSync(copies)).toBe(true)
  expect(existsSync(stablePath)).toBe(true)
  expect(lines).toContain(`removed ${branchPath}`)
  expect(lines.some((line) => line.includes('store'))).toBe(false)
})

test('jobduck-local uninstall works the same, and a second run finds nothing left to remove', () => {
  const localPath = installBuild('jobduck-local')
  const kept = storeFiles()
  writeOldCopies()
  const store = snapshot(box.home)
  expect(uninstall('jobduck-local')).toBe(0)
  expect(existsSync(localPath)).toBe(false)
  expect(snapshot(box.home)).toEqual(store)
  for (const file of kept) expect(existsSync(file)).toBe(true)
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
  expect(errors[0]).toContain('release channel')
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
