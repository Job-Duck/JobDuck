import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { type Sandbox, sandbox } from './helpers'
import { RevisionConflict } from '../src/engine/common/files'
import { loadSettings, readStoredSettings, writeSettings } from '../src/engine/settings/settings'
import { ensureHome, settingsPath } from '../src/engine/common/paths'

let box: Sandbox

beforeEach(() => {
  box = sandbox()
  ensureHome(box.home)
})

afterEach(() => box.cleanup())

test('writeSettings round-trips, keeps unknown tables and comments the choices', () => {
  const path = settingsPath(box.home)
  writeFileSync(path, `${readFileSync(path, 'utf8')}\n[custom]\nkeep = true\n`)
  const before = readStoredSettings(path)
  const next = structuredClone(before.permissions)
  next.modules.track = true
  next.apply.answers = { 'How did you hear about us?': 'Job board' }
  const after = writeSettings(next, before.revision, path)

  expect(after.permissions).toEqual(next)
  expect(loadSettings(path)).toEqual(next)
  const text = readFileSync(path, 'utf8')
  expect(text).toContain('[custom]')
  expect(text).toContain('autonomy = "auto"  # auto | confirm_each | confirm_batch | auto_after_approvals')
  expect(text).toContain('"How did you hear about us?" = "Job board"')
  expect(statSync(path).mode & 0o777).toBe(0o600)
})

test('writeSettings rejects a stale revision and unknown keys without writing', () => {
  const path = settingsPath(box.home)
  const original = readFileSync(path, 'utf8')
  const { permissions } = readStoredSettings(path)
  expect(() => writeSettings(permissions, 'stale', path)).toThrow(RevisionConflict)
  expect(() => writeSettings({ ...permissions, modules: { ...permissions.modules, fly: true } }, undefined, path)).toThrow(/fly/)
  expect(readFileSync(path, 'utf8')).toBe(original)
})
