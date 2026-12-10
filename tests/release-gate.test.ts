import { afterEach, beforeEach, expect, test } from 'bun:test'
import { join } from 'node:path'
import { type TempRepo, tempRepo } from './fixtures/git'

const GATE = join(import.meta.dir, '..', 'scripts', 'release-gate.ts')

let repo: TempRepo

const git = (...args: string[]) => repo.git(...args)
const commit = (files: Record<string, string>, message: string) => repo.commit(files, message)

const pkg = (version: string, extra = '') => `{\n  "name": "jobduck",\n  "version": "${version}",${extra}\n  "type": "module"\n}\n`

function gate(tag: string): { code: number; out: string; err: string } {
  const result = Bun.spawnSync(['bun', GATE, tag], { cwd: repo.dir, env: repo.env })
  return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() }
}

beforeEach(() => {
  repo = tempRepo({ prefix: 'jobduck-gate-', env: { RELEASE_DEV_REF: 'dev', RELEASE_MAIN_REF: 'main' } })
  commit({ 'package.json': pkg('0.1.0'), 'src.ts': 'one' }, 'first')
  git('tag', 'v0.1.0-rc.1')
  git('tag', 'v0.1.0')
  commit({ 'package.json': pkg('0.2.0-rc.1'), 'src.ts': 'two' }, 'feature')
  git('tag', 'v0.2.0-rc.1')
})
afterEach(() => repo.cleanup())

test('an rc tag on dev ships as a prerelease', () => {
  expect(gate('v0.2.0-rc.1')).toEqual({ code: 0, out: 'channel=rc\n', err: '' })
})

test('an rc tag off dev is refused', () => {
  git('switch', '-q', '-c', 'side')
  commit({ 'src.ts': 'untested' }, 'side work')
  git('tag', 'v0.2.0-rc.2')
  const result = gate('v0.2.0-rc.2')
  expect(result.code).toBe(1)
  expect(result.err).toContain('is not on dev')
})

test('a stable tag on main that only bumps the version after its rc ships', () => {
  commit({ 'package.json': pkg('0.2.0') }, 'release 0.2.0')
  git('branch', 'main')
  git('tag', 'v0.2.0')
  expect(gate('v0.2.0')).toEqual({ code: 0, out: 'channel=stable\nrc=v0.2.0-rc.1\nprevious=v0.1.0\n', err: '' })
})

test('a stable tag without a release candidate is refused', () => {
  commit({ 'package.json': pkg('0.3.0') }, 'skip the rc')
  git('branch', 'main')
  git('tag', 'v0.3.0')
  const result = gate('v0.3.0')
  expect(result.code).toBe(1)
  expect(result.err).toContain('no v0.3.0-rc.N tag')
})

test('a stable tag that changes code since its rc is refused', () => {
  commit({ 'package.json': pkg('0.2.0'), 'src.ts': 'last-minute fix' }, 'release 0.2.0')
  git('branch', 'main')
  git('tag', 'v0.2.0')
  const result = gate('v0.2.0')
  expect(result.code).toBe(1)
  expect(result.err).toContain('changes files since v0.2.0-rc.1: src.ts')
})

test('a stable tag that changes only files outside the package since its rc ships', () => {
  commit({ 'package.json': pkg('0.2.0'), 'docs/x.md': 'notes' }, 'release 0.2.0')
  git('branch', 'main')
  git('tag', 'v0.2.0')
  expect(gate('v0.2.0')).toEqual({ code: 0, out: 'channel=stable\nrc=v0.2.0-rc.1\nprevious=v0.1.0\n', err: '' })
})

test('a stable tag that changes package.json beyond the version is refused', () => {
  commit({ 'package.json': pkg('0.2.0', '\n  "dependencies": { "left-pad": "1.3.0" },') }, 'release 0.2.0')
  git('branch', 'main')
  git('tag', 'v0.2.0')
  const result = gate('v0.2.0')
  expect(result.code).toBe(1)
  expect(result.err).toContain('beyond the version')
})

test('a stable tag off main is refused', () => {
  commit({ 'package.json': pkg('0.2.0') }, 'release 0.2.0')
  git('tag', 'v0.2.0')
  git('branch', 'main', 'v0.1.0')
  const result = gate('v0.2.0')
  expect(result.code).toBe(1)
  expect(result.err).toContain('is not on main')
})

test('tags that are neither vX.Y.Z nor vX.Y.Z-rc.N are refused', () => {
  git('tag', 'v0.2.0-beta.1')
  const result = gate('v0.2.0-beta.1')
  expect(result.code).toBe(1)
  expect(result.err).toContain('neither vX.Y.Z nor vX.Y.Z-rc.N')
})
