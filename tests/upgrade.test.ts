import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  BRANCH_MANIFEST, BRANCH_TAG_PREFIX, DEV_TAG, RELEASE_REPO, assetName, channelOf, compareVersions, runUpgrade,
} from '../src/cli/commands/upgrade'
import type { FetchLike } from '../src/engine/common/fetch'
import { binaryIdentity } from '../src/engine/common/binary'
import { storePath } from '../src/engine/common/paths'

const CURRENT_VERSION = '0.1.1'
const NEW_VERSION = '9.9.9'
const ASSET = 'jobduck-darwin-arm64'
const NEW_BYTES = 'new jobduck binary'
const DOWNLOAD = `https://github.com/${RELEASE_REPO}/releases/download/v${NEW_VERSION}`
const CDN = 'https://objects.githubusercontent.com/release-asset'

let dir: string
let execPath: string
let calls: { url: string; init: RequestInit }[]
let lines: string[]
let errors: string[]
let restarts: number

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jobduck-upgrade-'))
  execPath = join(dir, 'jobduck')
  writeFileSync(execPath, 'old jobduck binary', { mode: 0o755 })
  calls = []
  lines = []
  errors = []
  restarts = 0
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const sha = (text: string) => createHash('sha256').update(text).digest('hex')

function release(tag = `v${NEW_VERSION}`) {
  return {
    tag_name: tag,
    assets: [ASSET, 'jobduck-linux-x64', 'SHA256SUMS'].map((name) => ({ name, browser_download_url: `${DOWNLOAD}/${name}` })),
  }
}

interface GithubOptions { tag?: string; api?: (url: string) => unknown; sums?: string; binary?: string; binaryRedirect?: string }

function github(options: GithubOptions = {}): FetchLike {
  const sums = options.sums ?? `${sha(NEW_BYTES)}  ${ASSET}\n${sha('linux')}  jobduck-linux-x64\n`
  return async (url, init) => {
    calls.push({ url, init })
    if (url.startsWith(`https://api.github.com/repos/${RELEASE_REPO}/releases`)) return Response.json(options.api ? options.api(url) : release(options.tag))
    if (url === `${DOWNLOAD}/SHA256SUMS`) return new Response(sums)
    if (url === `${DOWNLOAD}/${ASSET}`) {
      return new Response(null, { status: 302, headers: { Location: options.binaryRedirect ?? `${CDN}/${ASSET}?sig=abc` } })
    }
    if (url === `${CDN}/${ASSET}?sig=abc`) return new Response(options.binary ?? NEW_BYTES)
    return new Response('not found', { status: 404 })
  }
}

const run = (fetch: FetchLike, extra: Parameters<typeof runUpgrade>[0] = {}) => runUpgrade({
  fetch, execPath, binary: binaryIdentity(execPath, {}), currentVersion: CURRENT_VERSION, platform: 'darwin', arch: 'arm64', out: (line) => { lines.push(line) }, err: (line) => { errors.push(line) },
  restartDashboard: async () => { restarts++; return null }, ...extra,
})

test('asset names follow jobduck-<os>-<arch> with .exe on Windows', () => {
  expect(assetName('darwin', 'arm64')).toBe('jobduck-darwin-arm64')
  expect(assetName('linux', 'x64')).toBe('jobduck-linux-x64')
  expect(assetName('win32', 'x64')).toBe('jobduck-windows-x64.exe')
  expect(() => assetName('freebsd', 'x64')).toThrow('no jobduck release for freebsd-x64')
  expect(() => assetName('linux', 'ia32')).toThrow()
})

test('a verified download replaces the executable', async () => {
  expect(await run(github())).toBe(0)
  expect(readFileSync(execPath, 'utf8')).toBe(NEW_BYTES)
  expect(statSync(execPath).mode & 0o777).toBe(0o755)
  expect(existsSync(`${execPath}.new`)).toBe(false)
  expect(existsSync(`${execPath}.old`)).toBe(false)
  expect(lines).toEqual([`upgraded ${CURRENT_VERSION} -> ${NEW_VERSION}`])
  expect(errors).toEqual([])
  const api = calls[0]!
  expect(api.url).toBe(`https://api.github.com/repos/${RELEASE_REPO}/releases/latest`)
  expect(api.init.headers).toMatchObject({ Accept: 'application/vnd.github+json', 'User-Agent': `jobduck/${CURRENT_VERSION}` })
  expect(calls.map((call) => call.url).slice(1)).toEqual([`${DOWNLOAD}/SHA256SUMS`, `${DOWNLOAD}/${ASSET}`, `${CDN}/${ASSET}?sig=abc`])
})

test('a checksum mismatch leaves the executable untouched', async () => {
  expect(await run(github({ binary: 'tampered bytes' }))).toBe(1)
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
  expect(existsSync(`${execPath}.new`)).toBe(false)
  expect(errors[0]).toContain(`checksum mismatch for ${ASSET}`)
  expect(lines).toEqual([])
})

test('a SHA256SUMS without a line for the asset refuses to upgrade', async () => {
  expect(await run(github({ sums: `${sha('linux')}  jobduck-linux-x64\n` }))).toBe(1)
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
  expect(errors[0]).toContain(`SHA256SUMS has no line for ${ASSET}`)
  expect(calls.some((call) => call.url.includes(CDN))).toBe(false)
})

test('--check prints current and latest without downloading', async () => {
  expect(await run(github(), { check: true })).toBe(0)
  expect(lines).toEqual([`current ${CURRENT_VERSION}`, `latest ${NEW_VERSION}`, 'channel stable'])
  expect(calls).toHaveLength(1)
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
})

test('--check returns 1 on a network failure', async () => {
  const offline: FetchLike = async () => { throw new Error('getaddrinfo ENOTFOUND api.github.com') }
  expect(await run(offline, { check: true })).toBe(1)
  expect(errors[0]).toContain('ENOTFOUND')
})

test('the same version reports already up to date and downloads nothing', async () => {
  expect(await run(github({ tag: `v${CURRENT_VERSION}` }))).toBe(0)
  expect(lines).toEqual([`already up to date (${CURRENT_VERSION})`])
  expect(calls).toHaveLength(1)
})

test('an explicit version fetches that release tag', async () => {
  expect(await run(github(), { version: NEW_VERSION, check: true })).toBe(0)
  expect(calls[0]!.url).toBe(`https://api.github.com/repos/${RELEASE_REPO}/releases/tags/v${NEW_VERSION}`)
})

test('a redirect off GitHub is never followed', async () => {
  expect(await run(github({ binaryRedirect: 'https://evil.example.com/jobduck' }))).toBe(1)
  expect(errors[0]).toContain('refusing to fetch from evil.example.com')
  expect(calls.some((call) => call.url.includes('evil.example.com'))).toBe(false)
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
})

test('on Windows the running file is moved to .old before the swap', async () => {
  const sums = `${sha(NEW_BYTES)}  jobduck-windows-x64.exe\n`
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init })
    if (url.startsWith('https://api.github.com/')) {
      return Response.json({
        tag_name: `v${NEW_VERSION}`,
        assets: ['jobduck-windows-x64.exe', 'SHA256SUMS'].map((name) => ({ name, browser_download_url: `${DOWNLOAD}/${name}` })),
      })
    }
    return new Response(url.endsWith('SHA256SUMS') ? sums : NEW_BYTES)
  }
  expect(await run(fetch, { platform: 'win32', arch: 'x64' })).toBe(0)
  expect(readFileSync(execPath, 'utf8')).toBe(NEW_BYTES)
  expect(readFileSync(`${execPath}.old`, 'utf8')).toBe('old jobduck binary')
})

test('versions order by semver: dev < rc < stable within a version, rc.10 after rc.9', () => {
  const sorted = ['0.2.0-rc.1', '0.1.1', '0.1.1-rc.10', '0.1.0', '0.1.1-rc.9', '0.1.1-dev.3+abc1234', 'v0.1.1-rc.2']
    .sort(compareVersions)
  expect(sorted).toEqual(['0.1.0', '0.1.1-dev.3+abc1234', 'v0.1.1-rc.2', '0.1.1-rc.9', '0.1.1-rc.10', '0.1.1', '0.2.0-rc.1'])
  expect(() => compareVersions('0.1', '0.1.0')).toThrow()
})

test('the channel follows the installed version', () => {
  expect(channelOf('0.1.1')).toBe('stable')
  expect(channelOf('0.2.0-rc.1')).toBe('rc')
  expect(channelOf('0.1.2-dev.7+abc1234')).toBe('dev')
})

test('jobduck-rc and jobduck-dev look on their own channel, jobduck on its installed version\'s', async () => {
  const dev = { ...release(DEV_TAG), name: '9.9.9-dev.4.gh12' }
  const api = (url: string) => url.endsWith(DEV_TAG) ? dev : url.endsWith('latest') ? release() : [release('v9.9.9-rc.2')]
  const checkAs = async (name: string, currentVersion = CURRENT_VERSION) => {
    lines = []
    expect(await run(github({ api }), { check: true, currentVersion, binary: binaryIdentity(join(dir, name), {}) })).toBe(0)
    return lines.at(-1)
  }
  expect(await checkAs('jobduck-rc')).toBe('channel rc')
  expect(await checkAs('jobduck-dev')).toBe('channel dev')
  expect(await checkAs('jobduck-dev.exe')).toBe('channel dev')
  expect(await checkAs('jobduck-rc', '0.1.2-dev.7.gh3')).toBe('channel rc')
  expect(await checkAs('jobduck')).toBe('channel stable')
  expect(await checkAs('jobduck', '0.2.0-rc.1')).toBe('channel rc')
  expect(await checkAs('jobduck', '0.1.2-dev.7.gh3')).toBe('channel dev')
})

test('jobduck-dev upgrades from dev-latest without --channel', async () => {
  const dev = { ...release(DEV_TAG), name: '9.9.9-dev.4.gh12' }
  expect(await run(github({ api: () => dev }), { binary: binaryIdentity(join(dir, 'jobduck-dev'), {}) })).toBe(0)
  expect(calls[0]!.url).toBe(`https://api.github.com/repos/${RELEASE_REPO}/releases/tags/${DEV_TAG}`)
  expect(lines).toEqual([`upgraded ${CURRENT_VERSION} -> 9.9.9-dev.4.gh12`])
})

test('the rc channel picks the highest stable or rc release, skipping drafts and dev builds', async () => {
  const list = [
    release('v9.9.8'),
    release(DEV_TAG),
    { ...release('v9.9.9-rc.3'), draft: true },
    release('v9.9.9-rc.2'),
    release('nightly'),
  ]
  expect(await run(github({ api: () => list }), { channel: 'rc', check: true })).toBe(0)
  expect(calls[0]!.url).toBe(`https://api.github.com/repos/${RELEASE_REPO}/releases?per_page=30`)
  expect(lines).toEqual([`current ${CURRENT_VERSION}`, 'latest 9.9.9-rc.2', 'channel rc'])
})

test('the stable channel never downgrades on its own', async () => {
  expect(await run(github({ tag: 'v0.0.1' }))).toBe(0)
  expect(lines[0]).toContain(`current ${CURRENT_VERSION} is newer than the latest stable release 0.0.1`)
  expect(calls).toHaveLength(1)
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
})

test('another channel installs its binary beside this one even when it is older, leaving this one unchanged', async () => {
  expect(await run(github({ api: () => [release('v0.0.1-rc.1')] }), { channel: 'rc' })).toBe(0)
  expect(lines).toEqual([`installed jobduck-rc 0.0.1-rc.1 at ${join(dir, 'jobduck-rc')}`])
  expect(readFileSync(join(dir, 'jobduck-rc'), 'utf8')).toBe(NEW_BYTES)
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
  expect(restarts).toBe(0)
})

test('the dev channel installs the rolling dev-latest build named by its title', async () => {
  const dev = { ...release(DEV_TAG), name: '9.9.9-dev.4+abc1234' }
  expect(await run(github({ api: () => dev }), { channel: 'dev', binary: binaryIdentity(join(dir, 'jobduck-dev'), {}) })).toBe(0)
  expect(calls[0]!.url).toBe(`https://api.github.com/repos/${RELEASE_REPO}/releases/tags/${DEV_TAG}`)
  expect(lines).toEqual([`upgraded ${CURRENT_VERSION} -> 9.9.9-dev.4+abc1234`])
  expect(readFileSync(execPath, 'utf8')).toBe(NEW_BYTES)
})

test('a v-prefixed dev-latest title installs as the bare dev version', async () => {
  const dev = { ...release(DEV_TAG), name: 'v9.9.9-dev.4.gh12' }
  expect(await run(github({ api: () => dev }), { channel: 'dev', binary: binaryIdentity(join(dir, 'jobduck-dev'), {}) })).toBe(0)
  expect(lines).toEqual([`upgraded ${CURRENT_VERSION} -> 9.9.9-dev.4.gh12`])
  expect(readFileSync(execPath, 'utf8')).toBe(NEW_BYTES)
})

test('a dev-latest release without a dev version title is refused', async () => {
  expect(await run(github({ api: () => ({ ...release(DEV_TAG), name: 'dev-latest' }) }), { channel: 'dev' })).toBe(1)
  expect(errors[0]).toContain('not titled with a dev version')
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
})

test('a version and a channel together are refused', async () => {
  expect(await run(github(), { version: NEW_VERSION, channel: 'rc' })).toBe(1)
  expect(errors[0]).toContain('only one of')
  expect(calls).toHaveLength(0)
})

test('a successful upgrade restarts the running dashboard after the swap', async () => {
  const record = { pid: 42, port: 4848, url: 'http://127.0.0.1:4848', workspace: dir }
  let swapped: string | undefined
  expect(await run(github(), {
    restartDashboard: async () => { restarts++; swapped = readFileSync(execPath, 'utf8'); return record },
  })).toBe(0)
  expect(restarts).toBe(1)
  expect(swapped).toBe(NEW_BYTES)
  expect(lines).toEqual([`upgraded ${CURRENT_VERSION} -> ${NEW_VERSION}`, `restarted the dashboard at ${record.url} on ${NEW_VERSION}`])
  expect(errors).toEqual([])
})

test('no live dashboard means no restart line', async () => {
  expect(await run(github())).toBe(0)
  expect(restarts).toBe(1)
  expect(lines).toEqual([`upgraded ${CURRENT_VERSION} -> ${NEW_VERSION}`])
})

test('--check, up to date, a checksum mismatch and a failed download never restart the dashboard', async () => {
  await run(github(), { check: true })
  await run(github({ tag: `v${CURRENT_VERSION}` }))
  await run(github({ binary: 'tampered bytes' }))
  await run(github({ binaryRedirect: `${CDN}/missing` }))
  expect(restarts).toBe(0)
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
})

test('a failed dashboard restart still completes the upgrade and warns on err', async () => {
  expect(await run(github(), {
    restartDashboard: async () => { throw new Error('the dashboard did not start within 5s; run jobduck dashboard to see why') },
  })).toBe(0)
  expect(readFileSync(execPath, 'utf8')).toBe(NEW_BYTES)
  expect(lines).toEqual([`upgraded ${CURRENT_VERSION} -> ${NEW_VERSION}`])
  expect(errors).toEqual([
    'could not restart the dashboard: the dashboard did not start within 5s; run jobduck dashboard to see why; run jobduck dashboard --background to start it on the new build',
  ])
})

const devRelease = { ...release(DEV_TAG), name: '9.9.9-dev.4.gh12' }
const branchRelease = (suffix: string) => ({ ...release(`${BRANCH_TAG_PREFIX}${suffix}`), name: 'v9.9.9-dev.5.gh40' })
const branchApi = (url: string) => branchRelease(url.slice(url.lastIndexOf(BRANCH_TAG_PREFIX) + BRANCH_TAG_PREFIX.length))

test('jobduck upgrade --channel dev installs jobduck-dev beside it and leaves jobduck unchanged', async () => {
  expect(await run(github({ api: () => devRelease }), { channel: 'dev' })).toBe(0)
  expect(readFileSync(join(dir, 'jobduck-dev'), 'utf8')).toBe(NEW_BYTES)
  expect(statSync(join(dir, 'jobduck-dev')).mode & 0o777).toBe(0o755)
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
  expect(lines).toEqual([`installed jobduck-dev 9.9.9-dev.4.gh12 at ${join(dir, 'jobduck-dev')}`])
  expect(restarts).toBe(0)

  calls = []
  lines = []
  expect(await run(github({ api: () => devRelease }), { channel: 'dev' })).toBe(0)
  expect(lines).toEqual(['jobduck-dev is already up to date (9.9.9-dev.4.gh12)'])
  expect(calls.some((call) => call.url.endsWith(ASSET))).toBe(false)
})

test('jobduck-dev upgrade --channel stable installs jobduck beside it', async () => {
  const devPath = join(dir, 'jobduck-dev')
  writeFileSync(devPath, 'old dev binary', { mode: 0o755 })
  rmSync(execPath)
  expect(await run(github(), { channel: 'stable', execPath: devPath, binary: binaryIdentity(devPath, {}) })).toBe(0)
  expect(readFileSync(execPath, 'utf8')).toBe(NEW_BYTES)
  expect(readFileSync(devPath, 'utf8')).toBe('old dev binary')
})

test('upgrade --branch feat/x installs the branch-feat-x release as jobduck-feat-x and drops its store copy', async () => {
  const home = join(dir, 'home')
  const copy = storePath(home, binaryIdentity(join(dir, 'jobduck-feat-x'), {}))
  mkdirSync(dirname(copy), { recursive: true })
  writeFileSync(copy, 'stale copy')
  writeFileSync(`${copy}-wal`, 'stale wal')

  expect(await run(github({ api: branchApi }), { branch: 'feat/x', home })).toBe(0)
  expect(calls[0]!.url).toBe(`https://api.github.com/repos/${RELEASE_REPO}/releases/tags/branch-feat-x`)
  expect(readFileSync(join(dir, 'jobduck-feat-x'), 'utf8')).toBe(NEW_BYTES)
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
  expect(JSON.parse(readFileSync(join(dir, BRANCH_MANIFEST), 'utf8'))).toEqual({ 'feat-x': 'feat/x' })
  expect(existsSync(copy)).toBe(false)
  expect(existsSync(`${copy}-wal`)).toBe(false)
  expect(lines).toEqual([
    `installed jobduck-feat-x 9.9.9-dev.5.gh40 at ${join(dir, 'jobduck-feat-x')}`,
    'dropped the jobduck-feat-x store copy; its next open copies the real store again',
  ])
})

test('a branch build checks its checksum like every download', async () => {
  expect(await run(github({ api: branchApi, binary: 'tampered bytes' }), { branch: 'feat/x', home: null })).toBe(1)
  expect(errors[0]).toContain(`checksum mismatch for ${ASSET}`)
  expect(existsSync(join(dir, 'jobduck-feat-x'))).toBe(false)
  expect(existsSync(join(dir, BRANCH_MANIFEST))).toBe(false)
})

test('branches named dev, rc, local, a release target in any case, or no binary name are refused before any download', async () => {
  for (const branch of ['dev', 'rc', 'local', 'darwin-arm64', 'Dev', 'RC', 'Local', 'DARWIN-ARM64', 'feat x', '/x', '']) {
    errors = []
    expect(await run(github({ api: branchApi }), { branch, home: null })).toBe(1)
    expect(errors[0]).toMatch(/a name Job Duck keeps for itself|does not give a binary name/)
  }
  expect(calls).toHaveLength(0)
})

test('upgrade --branch feat/X installs the lower-cased branch-feat-x release as jobduck-feat-x', async () => {
  expect(await run(github({ api: branchApi }), { branch: 'feat/X', home: null })).toBe(0)
  expect(calls[0]!.url).toBe(`https://api.github.com/repos/${RELEASE_REPO}/releases/tags/branch-feat-x`)
  expect(readFileSync(join(dir, 'jobduck-feat-x'), 'utf8')).toBe(NEW_BYTES)
  expect(JSON.parse(readFileSync(join(dir, BRANCH_MANIFEST), 'utf8'))).toEqual({ 'feat-x': 'feat/X' })
})

test('jobduck-local upgrade with no options or a version refuses and leaves its binary unchanged', async () => {
  const localPath = join(dir, 'jobduck-local')
  writeFileSync(localPath, 'local build', { mode: 0o755 })
  const local = { execPath: localPath, binary: binaryIdentity(localPath, {}), home: null }
  expect(await run(github(), local)).toBe(1)
  expect(errors[0]).toContain('bun run install:local')
  expect(await run(github(), { ...local, version: NEW_VERSION })).toBe(1)
  expect(calls).toHaveLength(0)
  expect(readFileSync(localPath, 'utf8')).toBe('local build')
})

test('jobduck-local upgrade --channel stable installs jobduck beside it', async () => {
  const localPath = join(dir, 'jobduck-local')
  writeFileSync(localPath, 'local build', { mode: 0o755 })
  expect(await run(github(), { channel: 'stable', execPath: localPath, binary: binaryIdentity(localPath, {}), home: null })).toBe(0)
  expect(readFileSync(execPath, 'utf8')).toBe(NEW_BYTES)
  expect(readFileSync(localPath, 'utf8')).toBe('local build')
})

test('a second branch that maps to an installed name is refused; the same branch upgrades it', async () => {
  expect(await run(github({ api: branchApi }), { branch: 'feat/x', home: null })).toBe(0)
  writeFileSync(join(dir, 'jobduck-feat-x'), 'installed feat/x', { mode: 0o755 })

  errors = []
  expect(await run(github({ api: branchApi }), { branch: 'feat-x', home: null })).toBe(1)
  expect(errors[0]).toContain("jobduck-feat-x is already installed from branch 'feat/x'; branch 'feat-x' maps to the same name")
  expect(readFileSync(join(dir, 'jobduck-feat-x'), 'utf8')).toBe('installed feat/x')

  expect(await run(github({ api: branchApi }), { branch: 'feat/x', home: null })).toBe(0)
  expect(readFileSync(join(dir, 'jobduck-feat-x'), 'utf8')).toBe(NEW_BYTES)
  expect(JSON.parse(readFileSync(join(dir, BRANCH_MANIFEST), 'utf8'))).toEqual({ 'feat-x': 'feat/x' })
})

test('a branch binary upgrades itself from its own branch release and drops its store copy', async () => {
  const branchPath = join(dir, 'jobduck-feat-x')
  writeFileSync(branchPath, 'old branch binary', { mode: 0o755 })
  writeFileSync(join(dir, BRANCH_MANIFEST), JSON.stringify({ 'feat-x': 'feat/x' }))
  const home = join(dir, 'home')
  const copy = storePath(home, binaryIdentity(branchPath, {}))
  mkdirSync(dirname(copy), { recursive: true })
  writeFileSync(copy, 'stale copy')

  expect(await run(github({ api: branchApi }), { execPath: branchPath, binary: binaryIdentity(branchPath, {}), home })).toBe(0)
  expect(calls[0]!.url).toBe(`https://api.github.com/repos/${RELEASE_REPO}/releases/tags/branch-feat-x`)
  expect(readFileSync(branchPath, 'utf8')).toBe(NEW_BYTES)
  expect(lines[0]).toBe(`upgraded ${CURRENT_VERSION} -> 9.9.9-dev.5.gh40`)
  expect(existsSync(copy)).toBe(false)
  expect(JSON.parse(readFileSync(join(dir, BRANCH_MANIFEST), 'utf8'))).toEqual({ 'feat-x': 'feat/x' })
  expect(restarts).toBe(1)
})

test('--branch with --check prints the branch build without downloading', async () => {
  expect(await run(github({ api: branchApi }), { branch: 'feat/x', check: true })).toBe(0)
  expect(lines).toEqual([`current ${CURRENT_VERSION}`, 'latest 9.9.9-dev.5.gh40', 'branch feat/x'])
  expect(calls).toHaveLength(1)
})

test('a raw release asset name is the stable jobduck and upgrades itself in place', async () => {
  const rawPath = join(dir, ASSET)
  writeFileSync(rawPath, 'old raw binary', { mode: 0o755 })
  expect(binaryIdentity(rawPath, {})).toEqual(binaryIdentity(execPath, {}))
  expect(await run(github(), { channel: 'stable', execPath: rawPath, binary: binaryIdentity(rawPath, {}) })).toBe(0)
  expect(readFileSync(rawPath, 'utf8')).toBe(NEW_BYTES)
  expect(readFileSync(execPath, 'utf8')).toBe('old jobduck binary')
  expect(lines).toEqual([`upgraded ${CURRENT_VERSION} -> ${NEW_VERSION}`])
})

test('--branch is refused together with a version or a channel', async () => {
  expect(await run(github(), { branch: 'feat/x', channel: 'dev' })).toBe(1)
  expect(await run(github(), { branch: 'feat/x', version: NEW_VERSION })).toBe(1)
  expect(calls).toHaveLength(0)
})

test('the dev-channel workflow builds a named branch only when dispatched with one', () => {
  const workflow = readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'dev-channel.yml'), 'utf8')
  const triggers = workflow.slice(workflow.indexOf('\non:\n'), workflow.indexOf('\npermissions:'))
  expect(triggers.match(/^ {2}[a-z_]+:/gm)).toEqual(['  schedule:', '  workflow_dispatch:'])
  expect(triggers).toMatch(/ {6}branch:\n(?: {8}.*\n)*? {8}required: false\n/)
  expect(workflow).toContain('BRANCH: ${{ inputs.branch }}')
  expect(workflow).toContain('if [ -n "$BRANCH" ]; then')
  expect(workflow).toContain('echo "tag=branch-$suffix" >> "$GITHUB_OUTPUT"')
  expect(workflow).toMatch(/- name: Replace the branch prerelease\n {8}if: needs\.check\.outputs\.tag != ''/)
  expect(workflow).toMatch(/- name: Replace the dev-latest prerelease\n {8}if: needs\.check\.outputs\.tag == ''/)
  expect(workflow).toContain("group: ${{ inputs.branch && format('branch-build-{0}', inputs.branch) || 'dev-channel' }}")
})

test.if(Bun.which('bash') !== null)('the dev-channel workflow refuses reserved names in any case and tags the lower-cased suffix', () => {
  const workflow = readFileSync(join(import.meta.dir, '..', '.github', 'workflows', 'dev-channel.yml'), 'utf8')
  const start = workflow.indexOf('suffix=')
  const nameCheck = workflow.slice(start, workflow.indexOf('sha=$(', start)).replace(/^ +/gm, '')
  const runCheck = (branch: string) => {
    const result = Bun.spawnSync(['bash', '-c', `${nameCheck}\necho "tag=branch-$suffix"`], { env: { ...process.env, BRANCH: branch } })
    return { code: result.exitCode, output: `${result.stdout.toString()}${result.stderr.toString()}` }
  }
  for (const branch of ['dev', 'Dev', 'RC', 'Local', 'DARWIN-ARM64', 'Windows-X64']) {
    const result = runCheck(branch)
    expect(result.code).toBe(1)
    expect(result.output).toContain('a name Job Duck keeps for itself')
  }
  expect(runCheck('feat/X')).toEqual({ code: 0, output: 'tag=branch-feat-x\n' })
})
