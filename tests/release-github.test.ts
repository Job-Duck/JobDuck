import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FetchLike } from '../src/engine/common/fetch'
import { ReleaseError } from '../src/engine/release/error'
import {
  DEV_TAG, GITHUB_API, type GithubClient, RELEASE_REPO, type Release, findRelease, findTitledRelease, isGithubHost, userAgentFor,
} from '../src/engine/release/github'
import { downloadVerified, holdsChecksum, locateBinary, sha256, swapBinary } from '../src/engine/release/install'

const ASSET = 'jobduck-linux-x64'
const BYTES = 'binary bytes'
const DOWNLOAD = `https://github.com/${RELEASE_REPO}/releases/download/v1.0.0`
const sha = (text: string) => createHash('sha256').update(text).digest('hex')

const RELEASE: Release = {
  tag_name: 'v1.0.0',
  assets: [ASSET, 'SHA256SUMS'].map((name) => ({ name, browser_download_url: `${DOWNLOAD}/${name}` })),
}

let dir: string
let urls: string[]

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jobduck-release-github-'))
  urls = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function client(routes: Record<string, () => Response>): GithubClient {
  const fetch: FetchLike = async (url) => {
    urls.push(url)
    return routes[url]?.() ?? new Response('not found', { status: 404 })
  }
  return { fetch, userAgent: userAgentFor('0.1.0') }
}

const downloads = (sums = `${sha(BYTES)}  ${ASSET}\n`, bytes = BYTES) => client({
  [`${DOWNLOAD}/SHA256SUMS`]: () => new Response(sums),
  [`${DOWNLOAD}/${ASSET}`]: () => new Response(bytes),
})

test('only https github.com and githubusercontent.com hosts are allowed', () => {
  expect(GITHUB_API).toBe('https://api.github.com')
  expect(isGithubHost(new URL(GITHUB_API))).toBe(true)
  expect(isGithubHost(new URL('https://objects.githubusercontent.com/x'))).toBe(true)
  expect(isGithubHost(new URL('http://github.com/x'))).toBe(false)
  expect(isGithubHost(new URL('https://github.com.evil.example/x'))).toBe(false)
})

test('a redirect to another host is refused', async () => {
  const redirecting = client({
    [`${GITHUB_API}/repos/${RELEASE_REPO}/releases/latest`]: () => new Response(null, { status: 302, headers: { Location: 'https://example.com/x' } }),
  })
  await expect(findRelease(redirecting, undefined, 'stable')).rejects.toThrow('refusing to fetch from example.com')
})

test('the dev build is read from its title', async () => {
  const dev = client({
    [`${GITHUB_API}/repos/${RELEASE_REPO}/releases/tags/${DEV_TAG}`]: () => Response.json({ ...RELEASE, name: 'v1.1.0-dev.3.gh7' }),
  })
  expect((await findRelease(dev, undefined, 'dev')).version).toBe('1.1.0-dev.3.gh7')
})

test('a branch release without a version title is refused', async () => {
  const branch = client({ [`${GITHUB_API}/repos/${RELEASE_REPO}/releases/tags/branch-x`]: () => Response.json({ ...RELEASE, name: 'x' }) })
  await expect(findTitledRelease(branch, 'branch-x', 'branch build branch-x')).rejects.toThrow(ReleaseError)
})

test('a binary verified against SHA256SUMS is swapped in executable', async () => {
  const github = downloads()
  const binary = await locateBinary(github, RELEASE, ASSET)
  expect(binary.checksum).toBe(sha(BYTES))
  const destination = join(dir, 'jobduck')
  writeFileSync(destination, 'old')
  swapBinary(destination, await downloadVerified(github, binary), 'linux')
  expect(readFileSync(destination, 'utf8')).toBe(BYTES)
  expect(statSync(destination).mode & 0o777).toBe(0o755)
  expect(existsSync(`${destination}.new`)).toBe(false)
  expect(holdsChecksum(destination, binary.checksum)).toBe(true)
  expect(sha256(new TextEncoder().encode(BYTES))).toBe(sha(BYTES))
})

test('on Windows the swap sets the old binary aside', () => {
  const destination = join(dir, 'jobduck.exe')
  writeFileSync(destination, 'old')
  swapBinary(destination, new TextEncoder().encode(BYTES), 'win32')
  expect(readFileSync(`${destination}.old`, 'utf8')).toBe('old')
  expect(readFileSync(destination, 'utf8')).toBe(BYTES)
})

test('a checksum mismatch is refused before any swap', async () => {
  const github = downloads(undefined, 'tampered')
  const binary = await locateBinary(github, RELEASE, ASSET)
  await expect(downloadVerified(github, binary)).rejects.toThrow(`checksum mismatch for ${ASSET}`)
})

test('a release without the binary or its checksum line is refused', async () => {
  await expect(locateBinary(downloads(), RELEASE, 'jobduck-darwin-arm64')).rejects.toThrow('release v1.0.0 has no jobduck-darwin-arm64')
  await expect(locateBinary(downloads('\n'), RELEASE, ASSET)).rejects.toThrow(`SHA256SUMS has no line for ${ASSET}; refusing to upgrade`)
  expect(urls.every((url) => url.startsWith('https://'))).toBe(true)
})
