import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { type Sandbox, sandbox } from './helpers'
import { RevisionConflict } from '../src/engine/common/files'
import { loadPermissions, readStoredPermissions, writePermissions } from '../src/engine/permissions/permissions'
import { ensureHome, permissionsPath } from '../src/engine/common/paths'

let box: Sandbox

beforeEach(() => {
  box = sandbox()
  ensureHome(box.home)
})

afterEach(() => box.cleanup())

test('writePermissions round-trips, keeps unknown tables and comments the choices', () => {
  const path = permissionsPath(box.home)
  writeFileSync(path, `${readFileSync(path, 'utf8')}\n[custom]\nkeep = true\n`)
  const before = readStoredPermissions(path)
  const next = structuredClone(before.permissions)
  next.modules.track = true
  next.apply.answers = { 'How did you hear about us?': 'Job board' }
  const after = writePermissions(next, before.revision, path)

  expect(after.permissions).toEqual(next)
  expect(loadPermissions(path)).toEqual(next)
  const text = readFileSync(path, 'utf8')
  expect(text).toContain('[custom]')
  expect(text).toContain('autonomy = "confirm_each"  # confirm_each | confirm_batch | auto_after_approvals')
  expect(text).toContain('"How did you hear about us?" = "Job board"')
  expect(statSync(path).mode & 0o777).toBe(0o600)
})

test('writePermissions rejects a stale revision and unknown keys without writing', () => {
  const path = permissionsPath(box.home)
  const original = readFileSync(path, 'utf8')
  const { permissions } = readStoredPermissions(path)
  expect(() => writePermissions(permissions, 'stale', path)).toThrow(RevisionConflict)
  expect(() => writePermissions({ ...permissions, modules: { ...permissions.modules, fly: true } }, undefined, path)).toThrow(/fly/)
  expect(readFileSync(path, 'utf8')).toBe(original)
})
