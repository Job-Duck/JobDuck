import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CHECKSUMS_ASSET, OS_NAMES, assetName, executableName, expectedChecksum, releaseTarget, setAside,
} from '../src/engine/common/binary'

const HASH = 'a'.repeat(64)

let dir: string
let binary: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jobduck-binary-'))
  binary = join(dir, 'jobduck')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

test('setAside moves the binary to .old and returns that path', () => {
  writeFileSync(binary, 'running build')
  const old = setAside(binary)
  expect(old).toBe(`${binary}.old`)
  expect(existsSync(binary)).toBe(false)
  expect(readFileSync(old, 'utf8')).toBe('running build')
})

test('setAside replaces an earlier .old', () => {
  writeFileSync(binary, 'running build')
  writeFileSync(`${binary}.old`, 'earlier build')
  expect(readFileSync(setAside(binary), 'utf8')).toBe('running build')
})

test('setAside with no binary only clears a stale .old', () => {
  writeFileSync(`${binary}.old`, 'earlier build')
  const old = setAside(binary)
  expect(existsSync(old)).toBe(false)
  expect(existsSync(binary)).toBe(false)
})

test('executable names gain .exe on Windows only', () => {
  expect(executableName('jobduck-local', 'win32')).toBe('jobduck-local.exe')
  expect(executableName('jobduck-local', 'darwin')).toBe('jobduck-local')
  expect(executableName('jobduck', 'linux')).toBe('jobduck')
})

test('platform and arch map to a release target and its asset name', () => {
  expect(OS_NAMES.win32).toBe('windows')
  expect(releaseTarget('darwin', 'arm64')).toBe('darwin-arm64')
  expect(releaseTarget('win32', 'x64')).toBe('windows-x64')
  expect(releaseTarget('freebsd', 'x64')).toBeUndefined()
  expect(releaseTarget('linux', 'ia32')).toBeUndefined()
  expect(assetName('linux', 'arm64')).toBe('jobduck-linux-arm64')
  expect(assetName('win32', 'x64')).toBe('jobduck-windows-x64.exe')
  expect(() => assetName('freebsd', 'x64')).toThrow('no jobduck release for freebsd-x64')
})

test('expectedChecksum reads text and binary-mode lines and lowercases the hash', () => {
  const sums = `${HASH.toUpperCase()}  jobduck-linux-x64\n${'b'.repeat(64)} *jobduck-windows-x64.exe\r\n`
  expect(CHECKSUMS_ASSET).toBe('SHA256SUMS')
  expect(expectedChecksum(sums, 'jobduck-linux-x64')).toBe(HASH)
  expect(expectedChecksum(sums, 'jobduck-windows-x64.exe')).toBe('b'.repeat(64))
})

test('expectedChecksum is undefined for a missing line or a malformed hash', () => {
  expect(expectedChecksum(`${HASH}  jobduck-linux-x64\n`, 'jobduck-darwin-arm64')).toBeUndefined()
  expect(expectedChecksum(`${HASH}  jobduck-linux-x64\n`, 'jobduck-linux')).toBeUndefined()
  expect(expectedChecksum('abc  jobduck-linux-x64\n', 'jobduck-linux-x64')).toBeUndefined()
  expect(expectedChecksum('', 'jobduck-linux-x64')).toBeUndefined()
})
