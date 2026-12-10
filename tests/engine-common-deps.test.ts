import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, sandbox } from './helpers'
import { runInit } from '../src/cli/commands/init'
import { ABANDONED_ERROR } from '../src/engine/db/scheduled-runs'
import {
  HOME_DIR, PACKAGE_VERSION, PERMISSIONS_FILE, SKILLS_VERSION_FILE, ensureHome, installSkills, installedSkillsPath,
} from '../src/engine/common/paths'
import { TEMPLATES } from '../src/engine/common/assets'

const PERMISSION_BITS = 0o777
const PRIVATE = 0o600
const WORLD_READABLE = 0o644
const quiet = () => undefined
const modeOf = (path: string) => statSync(path).mode & PERMISSION_BITS

let box: Sandbox

beforeEach(() => {
  box = sandbox()
})
afterEach(() => box.cleanup())

test('ABANDONED_ERROR keeps its text', () => {
  expect(ABANDONED_ERROR).toBe('did not finish within 2 hours; marked abandoned')
})

test('ensureHome writes the permissions template as a private file', () => {
  const { created } = ensureHome(box.home)
  const permissions = join(box.home, PERMISSIONS_FILE)
  expect(created).toContain(permissions)
  expect(readFileSync(permissions, 'utf8')).toBe(TEMPLATES[PERMISSIONS_FILE]!)
  expect(modeOf(permissions)).toBe(PRIVATE)
})

test('ensureHome leaves an existing permissions file alone', () => {
  mkdirSync(box.home, { recursive: true })
  const permissions = join(box.home, PERMISSIONS_FILE)
  writeFileSync(permissions, 'kept\n')
  expect(ensureHome(box.home).created).not.toContain(permissions)
  expect(readFileSync(permissions, 'utf8')).toBe('kept\n')
})

test('installSkills writes private skill files and version file, replacing a world-readable copy', () => {
  const first = installSkills(box.home)
  const versionFile = join(installedSkillsPath(box.home), SKILLS_VERSION_FILE)
  writeFileSync(versionFile, 'stale\n')
  chmodSync(versionFile, WORLD_READABLE)
  chmodSync(first[0]!, WORLD_READABLE)

  const written = installSkills(box.home)
  expect(written.length).toBeGreaterThan(0)
  for (const path of written) expect(modeOf(path)).toBe(PRIVATE)
  expect(readFileSync(versionFile, 'utf8')).toBe(`${PACKAGE_VERSION}\n`)
  expect(modeOf(versionFile)).toBe(PRIVATE)
  expect(readdirSync(installedSkillsPath(box.home)).filter((name) => name.endsWith('.tmp'))).toEqual([])
})

test('init writes the workspace home .gitignore as a private file', async () => {
  delete process.env.JOBDUCK_HOME
  const code = await runInit({
    workspace: box.workspace, userHome: box.userHome, pathEnv: '', yes: true, isTTY: false, dashboard: false, out: quiet, err: quiet,
  })
  expect(code).toBe(0)
  const ignore = join(box.workspace, HOME_DIR, '.gitignore')
  expect(readFileSync(ignore, 'utf8')).toBe('*\n')
  expect(modeOf(ignore)).toBe(PRIVATE)
})
