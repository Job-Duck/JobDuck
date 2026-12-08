import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { type Build, installLocal } from '../scripts/install-local'

let dir: string
let stableBin: string
let userHome: string
let lines: string[]
let builds: { root: string; entry: string; outfile: string }[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jobduck-install-local-'))
  stableBin = join(dir, 'stable-bin')
  userHome = join(dir, 'user-home')
  mkdirSync(stableBin)
  mkdirSync(userHome)
  lines = []
  builds = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const fakeBuild: Build = (root, entry, outfile) => {
  builds.push({ root, entry, outfile })
  writeFileSync(outfile, 'local build')
}

const HOST = process.platform
const exe = (name: string) => (HOST === 'win32' ? `${name}.exe` : name)

const install = (pathEnv: string, platform: NodeJS.Platform = HOST, build: Build = fakeBuild) =>
  installLocal({ root: dir, platform, pathEnv, userHome, build, out: (line) => lines.push(line) })

test('bun run install:local builds the checkout and installs it as jobduck-local beside the jobduck on PATH', () => {
  writeFileSync(join(stableBin, exe('jobduck')), 'stable build')
  const empty = join(dir, 'empty')
  mkdirSync(empty)
  const dest = install([empty, stableBin].join(delimiter))
  expect(dest).toBe(join(stableBin, exe('jobduck-local')))
  expect(readFileSync(dest, 'utf8')).toBe('local build')
  if (HOST !== 'win32') expect(statSync(dest).mode & 0o111).not.toBe(0)
  expect(readFileSync(join(stableBin, exe('jobduck')), 'utf8')).toBe('stable build')
  expect(builds).toEqual([{ root: resolve(dir), entry: join('src', 'cli', 'index.ts'), outfile: expect.any(String) }])
  expect(lines).toEqual([`Installed this checkout as jobduck-local at ${dest}`])
  expect(readdirSync(stableBin).sort()).toEqual([exe('jobduck'), exe('jobduck-local')])
})

test('a second install replaces jobduck-local', () => {
  writeFileSync(join(stableBin, 'jobduck'), 'stable build')
  install(stableBin, 'linux')
  const dest = install(stableBin, 'linux', (_root, _entry, outfile) => writeFileSync(outfile, 'newer build'))
  expect(readFileSync(dest, 'utf8')).toBe('newer build')
  expect(readdirSync(stableBin).sort()).toEqual(['jobduck', 'jobduck-local'])
})

test('with no jobduck on PATH it installs into ~/.local/bin and says how to put it on PATH', () => {
  const dest = install(stableBin, 'linux')
  expect(dest).toBe(join(userHome, '.local', 'bin', 'jobduck-local'))
  expect(existsSync(dest)).toBe(true)
  expect(lines[0]).toBe(`Installed this checkout as jobduck-local at ${dest}`)
  expect(lines[1]).toContain('is not on your PATH')
})

test('on Windows it installs jobduck-local.exe beside jobduck.exe and moves a running one aside', () => {
  writeFileSync(join(stableBin, 'jobduck.exe'), 'stable build')
  writeFileSync(join(stableBin, 'jobduck-local.exe'), 'old local build')
  const dest = install(stableBin, 'win32')
  expect(dest).toBe(join(stableBin, 'jobduck-local.exe'))
  expect(readFileSync(dest, 'utf8')).toBe('local build')
  expect(readFileSync(`${dest}.old`, 'utf8')).toBe('old local build')
})

test('a failed build installs nothing and leaves no staging folder behind', () => {
  writeFileSync(join(stableBin, 'jobduck'), 'stable build')
  expect(() => install(stableBin, 'linux', () => {
    throw new Error('bun build --compile exited 1')
  })).toThrow('exited 1')
  expect(readdirSync(stableBin)).toEqual(['jobduck'])
})
