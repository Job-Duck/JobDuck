import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BRANCH_MANIFEST, branchBinary, branchSuffix, claimBranch, writeManifest } from '../src/engine/release/branch'
import { ReleaseError } from '../src/engine/release/error'

let dir: string

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'jobduck-release-branch-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('branchSuffix flattens slashes and lowercases', () => {
  expect(branchSuffix(' Feat/X ')).toBe('feat-x')
  expect(branchBinary('feat-x')).toBe('jobduck-feat-x')
})

test('branchSuffix refuses unusable and reserved names', () => {
  expect(() => branchSuffix('-bad')).toThrow(ReleaseError)
  expect(() => branchSuffix('rc')).toThrow("would install as jobduck-rc, a name Job Duck keeps for itself")
  expect(() => branchSuffix('linux-x64')).toThrow(ReleaseError)
})

test('claimBranch records a new branch and keeps the existing owner', () => {
  expect(claimBranch(dir, { name: 'feat/x', suffix: 'feat-x' }, true)).toEqual({ 'feat-x': 'feat/x' })
  writeManifest(dir, { 'feat-x': 'feat/x' })
  expect(claimBranch(dir, { name: 'feat-x', suffix: 'feat-x' }, false)).toEqual({ 'feat-x': 'feat/x' })
  expect(readFileSync(join(dir, BRANCH_MANIFEST), 'utf8')).toBe('{\n  "feat-x": "feat/x"\n}\n')
})

test('an explicit claim refuses a suffix another branch installed', () => {
  writeManifest(dir, { 'feat-x': 'feat/x' })
  expect(() => claimBranch(dir, { name: 'feat-x', suffix: 'feat-x' }, true))
    .toThrow("jobduck-feat-x is already installed from branch 'feat/x'; branch 'feat-x' maps to the same name")
})

test('a manifest that is not a JSON object is refused', () => {
  writeFileSync(join(dir, BRANCH_MANIFEST), '[]')
  expect(() => claimBranch(dir, { name: 'a', suffix: 'a' }, true)).toThrow('is not a JSON object of binary suffix to branch')
})
