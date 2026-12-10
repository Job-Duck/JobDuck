import { afterEach, beforeEach, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { newerStoreMessage, runDoctor } from '../src/cli/commands/doctor'
import { loadMigrations } from '../src/engine/db/migrate'
import { type Sandbox, migratedDb, sandbox } from './helpers'

let box: Sandbox
let lines: string[]
const out = (line: string) => { lines.push(line) }
const latest = loadMigrations().at(-1)!

beforeEach(() => {
  box = sandbox()
  lines = []
})

afterEach(() => {
  box.cleanup()
  delete process.env.JOBDUCK_HOME
})

interface DatabaseCheck { ok: boolean; warn?: boolean; detail: string }

function databaseCheck(): { code: number; check: DatabaseCheck } {
  const code = runDoctor({ workspace: box.workspace, userHome: box.userHome, pathEnv: '', json: true, out })
  const report = JSON.parse(lines.join('\n')) as { checks: Array<DatabaseCheck & { name: string }> }
  return { code, check: report.checks.find((check) => check.name === 'database')! }
}

function recordMigration(version: number, name: string): void {
  const db = migratedDb(box.home)
  db.prepare('INSERT INTO schema_migrations (version, applied_at, name) VALUES (?, ?, ?)')
    .run(version, new Date().toISOString(), name)
  db.close()
}

test('a store at the build\'s migration passes without a warning', () => {
  migratedDb(box.home).close()
  const { check } = databaseCheck()
  expect(check).toEqual({ name: 'database', ok: true, detail: `migration version ${latest.version}` } as DatabaseCheck)
})

test('a store one migration ahead of the build passes with a warning naming both versions', () => {
  const ahead = latest.version + 1
  recordMigration(ahead, `${String(ahead).padStart(4, '0')}_from_a_newer_channel.sql`)
  const { check } = databaseCheck()
  expect(check.ok).toBe(true)
  expect(check.warn).toBe(true)
  expect(check.detail).toContain(`migration version ${ahead}`)
  expect(check.detail).toContain(`this build's ${latest.version}`)
  expect(check.detail).toBe(newerStoreMessage(ahead, latest.version))
  expect(check.detail).toContain('run jobduck upgrade')

  lines = []
  runDoctor({ workspace: box.workspace, userHome: box.userHome, pathEnv: '', out })
  expect(lines.find((line) => line.includes(' database: '))).toStartWith('warn database: ')
})

test('a store whose migration name differs from the build\'s still fails the doctor', () => {
  const db = migratedDb(box.home)
  db.prepare('UPDATE schema_migrations SET name = ? WHERE version = ?').run('from_another_branch.sql', latest.version)
  db.close()
  const { code, check } = databaseCheck()
  expect(code).toBe(1)
  expect(check.ok).toBe(false)
  expect(check.warn).toBeUndefined()
  expect(check.detail).toContain(`migration ${latest.version} is from_another_branch.sql`)
})

function permissionsCheck(): DatabaseCheck {
  runDoctor({ workspace: box.workspace, userHome: box.userHome, pathEnv: '', json: true, out })
  const report = JSON.parse(lines.join('\n')) as { checks: Array<DatabaseCheck & { name: string }> }
  return report.checks.find((check) => check.name === 'permissions.toml')!
}

test('a permissions.toml value this binary does not accept is a warning naming key, value and default, never a failure', () => {
  migratedDb(box.home).close()
  writeFileSync(join(box.home, 'permissions.toml'), '[modules]\ntrack = true\n[apply]\nsalary_mode = "future_mode"\n')
  const check = permissionsCheck()
  expect(check.ok).toBe(true)
  expect(check.warn).toBe(true)
  expect(check.detail).toBe(
    'parses; modules enabled: track; apply.salary_mode = "future_mode" is not a value this version accepts; using the default "match_scaled"',
  )

  lines = []
  runDoctor({ workspace: box.workspace, userHome: box.userHome, pathEnv: '', out })
  expect(lines.find((line) => line.includes(' permissions.toml: '))).toStartWith('warn permissions.toml: ')
})

test('a permissions.toml that is not valid TOML still fails the doctor', () => {
  migratedDb(box.home).close()
  writeFileSync(join(box.home, 'permissions.toml'), '[apply\n')
  const check = permissionsCheck()
  expect(check.ok).toBe(false)
  expect(check.warn).toBeUndefined()
})
