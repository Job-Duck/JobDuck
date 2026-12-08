import { createHash } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  type BinaryIdentity, RELEASE_TARGETS, RESERVED_SUFFIXES, type ReleaseTarget, STABLE_BINARY, binaryIdentity, releaseAssetName,
} from '../../engine/common/binary'
import { HTTP_CLIENT_ERROR_MIN, HTTP_REDIRECT_MIN } from '../../engine/common/http-status'
import { EXECUTABLE_FILE_MODE, PACKAGE_VERSION, discoverHome, storePath } from '../../engine/common/paths'
import { dropStoreCopy } from '../../engine/common/store-copy'
import type { FetchLike } from '../../engine/common/fetch'
import { type DashboardRecord, restartDashboard } from './dashboard'

export const RELEASE_REPO = 'Job-Duck/JobDuck'
export const CHECKSUMS_ASSET = 'SHA256SUMS'
export const DEV_TAG = 'dev-latest'
export const BRANCH_TAG_PREFIX = 'branch-'
export const BRANCH_MANIFEST = 'jobduck-branches.json'
export const CHANNELS = ['stable', 'rc', 'dev'] as const
export type Channel = typeof CHANNELS[number]

const MAX_REDIRECTS = 5
const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = { darwin: 'darwin', linux: 'linux', win32: 'windows' }

export interface UpgradeOptions {
  version?: string
  currentVersion?: string
  channel?: Channel
  branch?: string
  check?: boolean
  fetch?: FetchLike
  execPath?: string
  binary?: BinaryIdentity
  platform?: NodeJS.Platform
  arch?: string
  home?: string | null
  restartDashboard?: () => Promise<DashboardRecord | null>
  out?: (line: string) => void
  err?: (line: string) => void
}

interface ReleaseAsset {
  name: string
  browser_download_url: string
}

interface Release {
  tag_name: string
  name?: string | null
  draft?: boolean
  assets: ReleaseAsset[]
}

interface Version {
  core: [number, number, number]
  pre: string[]
}

class UpgradeError extends Error {}

export function parseVersion(text: string): Version | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text.trim())
  if (!match) return undefined
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ? match[4].split('.') : [] }
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) throw new UpgradeError(`cannot compare versions ${a} and ${b}`)
  for (let i = 0; i < left.core.length; i++) {
    if (left.core[i] !== right.core[i]) return left.core[i]! - right.core[i]!
  }
  if (!left.pre.length || !right.pre.length) return right.pre.length - left.pre.length
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const x = left.pre[i]
    const y = right.pre[i]
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1
    if (x === y) continue
    const xNum = /^\d+$/.test(x)
    const yNum = /^\d+$/.test(y)
    if (xNum && yNum) return Number(x) - Number(y)
    if (xNum !== yNum) return xNum ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

export function channelOf(version: string): Channel {
  const pre = parseVersion(version)?.pre ?? []
  if (pre[0] === 'dev') return 'dev'
  return pre.length ? 'rc' : 'stable'
}

export function binaryChannel(identity: BinaryIdentity, installed: string): Channel {
  return identity.kind === 'rc' || identity.kind === 'dev' ? identity.kind : channelOf(installed)
}

export function assetName(platform: NodeJS.Platform, arch: string): string {
  const target = `${OS_NAMES[platform] ?? platform}-${arch}`
  if (!(RELEASE_TARGETS as readonly string[]).includes(target)) throw new UpgradeError(`no jobduck release for ${platform}-${arch}`)
  return releaseAssetName(target as ReleaseTarget)
}

export const channelBinary = (channel: Channel): string => channel === 'stable' ? STABLE_BINARY : `${STABLE_BINARY}-${channel}`

export function branchSuffix(branch: string): string {
  const suffix = branch.trim().replaceAll('/', '-').toLowerCase()
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(suffix)) {
    throw new UpgradeError(`branch '${branch}' does not give a binary name: use letters, digits, '.', '_', '-' and '/'`)
  }
  if (RESERVED_SUFFIXES.includes(suffix)) throw new UpgradeError(`branch '${branch}' would install as jobduck-${suffix}, a name Job Duck keeps for itself`)
  return suffix
}

type BranchManifest = Record<string, string>

function readManifest(dir: string): BranchManifest {
  const path = join(dir, BRANCH_MANIFEST)
  if (!existsSync(path)) return {}
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new UpgradeError(`${path} is not a JSON object of binary suffix to branch`)
  return parsed as BranchManifest
}

function writeManifest(dir: string, manifest: BranchManifest): void {
  writeFileSync(join(dir, BRANCH_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`)
}

export function isGithubHost(url: URL): boolean {
  const host = url.hostname.toLowerCase()
  return url.protocol === 'https:' && (
    host === 'github.com' || host.endsWith('.github.com') || host.endsWith('.githubusercontent.com')
  )
}

async function request(fetch: FetchLike, url: string, headers: Record<string, string>): Promise<Response> {
  let current = new URL(url)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isGithubHost(current)) throw new UpgradeError(`refusing to fetch from ${current.hostname}`)
    const res = await fetch(current.toString(), { headers, redirect: 'manual' })
    if (res.status < HTTP_REDIRECT_MIN || res.status >= HTTP_CLIENT_ERROR_MIN) return res
    const location = res.headers.get('location')
    if (!location) throw new UpgradeError(`redirect without a location from ${current.hostname}`)
    current = new URL(location, current)
  }
  throw new UpgradeError('too many redirects')
}

async function fetchOk(fetch: FetchLike, url: string, headers: Record<string, string>, what: string): Promise<Response> {
  const res = await request(fetch, url, headers)
  if (!res.ok) throw new UpgradeError(`${what}: HTTP ${res.status}`)
  return res
}

function toRelease(raw: unknown): Release {
  const release = raw as Partial<Release>
  if (typeof release?.tag_name !== 'string' || !Array.isArray(release.assets)) {
    throw new UpgradeError('release response is missing tag_name or assets')
  }
  return { tag_name: release.tag_name, name: release.name, draft: release.draft, assets: release.assets }
}

async function getReleases(fetch: FetchLike, path: string, userAgent: string, what: string): Promise<unknown> {
  const res = await fetchOk(fetch, `https://api.github.com/repos/${RELEASE_REPO}/${path}`, {
    Accept: 'application/vnd.github+json',
    'User-Agent': userAgent,
  }, what)
  return res.json()
}

async function findTitledRelease(fetch: FetchLike, tag: string, userAgent: string, what: string): Promise<{ release: Release; version: string }> {
  const release = toRelease(await getReleases(fetch, `releases/tags/${tag}`, userAgent, what))
  const name = (release.name?.trim() ?? '').replace(/^v/, '')
  if (!parseVersion(name)) throw new UpgradeError(`the ${tag} release is not titled with a version`)
  return { release, version: name }
}

async function findRelease(
  fetch: FetchLike, version: string | undefined, channel: Channel, userAgent: string,
): Promise<{ release: Release; version: string }> {
  if (version) {
    const tag = `v${version.replace(/^v/, '')}`
    const release = toRelease(await getReleases(fetch, `releases/tags/${tag}`, userAgent, `release ${tag}`))
    return { release, version: release.tag_name.replace(/^v/, '') }
  }
  if (channel === 'stable') {
    const release = toRelease(await getReleases(fetch, 'releases/latest', userAgent, 'latest release'))
    return { release, version: release.tag_name.replace(/^v/, '') }
  }
  if (channel === 'dev') {
    const release = toRelease(await getReleases(fetch, `releases/tags/${DEV_TAG}`, userAgent, 'dev build'))
    const name = (release.name?.trim() ?? '').replace(/^v/, '')
    if (channelOf(name) !== 'dev') throw new UpgradeError(`the ${DEV_TAG} release is not titled with a dev version`)
    return { release, version: name }
  }
  const list = await getReleases(fetch, 'releases?per_page=30', userAgent, 'release list')
  if (!Array.isArray(list)) throw new UpgradeError('release list response is not a list')
  let best: { release: Release; version: string } | undefined
  for (const raw of list) {
    const release = toRelease(raw)
    const candidate = release.tag_name.replace(/^v/, '')
    if (release.draft || !parseVersion(candidate) || channelOf(candidate) === 'dev') continue
    if (!best || compareVersions(candidate, best.version) > 0) best = { release, version: candidate }
  }
  if (!best) throw new UpgradeError('no stable or rc release found')
  return best
}

export function expectedChecksum(sums: string, name: string): string | undefined {
  for (const line of sums.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line)
    if (match && match[2] === name) return match[1]!.toLowerCase()
  }
  return undefined
}

function defaultExecPath(): string {
  const path = process.execPath
  if (!/^jobduck(\.exe)?$/i.test(basename(path)) && !/^jobduck-/.test(basename(path))) {
    throw new UpgradeError(`upgrade replaces the installed jobduck binary; this process runs under ${path}`)
  }
  return path
}

async function restartRunningDashboard(): Promise<DashboardRecord | null> {
  const home = discoverHome()
  return home === undefined ? null : restartDashboard(home)
}

function swap(execPath: string, bytes: Uint8Array, platform: NodeJS.Platform): void {
  const next = `${execPath}.new`
  writeFileSync(next, bytes, { mode: EXECUTABLE_FILE_MODE })
  chmodSync(next, EXECUTABLE_FILE_MODE)
  try {
    if (platform === 'win32') {
      const old = `${execPath}.old`
      rmSync(old, { force: true })
      if (existsSync(execPath)) renameSync(execPath, old)
    }
    renameSync(next, execPath)
  } catch (error) {
    rmSync(next, { force: true })
    throw error
  }
}

interface Plan {
  release: Release
  version: string
  label: string
  binaryName: string
  self: boolean
  neverDowngrade: Channel | null
  branch?: { name: string; suffix: string }
}

async function plan(options: UpgradeOptions, fetch: FetchLike, installed: string, userAgent: string): Promise<Plan> {
  const given = [options.version, options.channel, options.branch].filter((value) => value !== undefined)
  if (given.length > 1) throw new UpgradeError('give only one of a version, --channel or --branch')
  const identity = options.binary ?? binaryIdentity()
  if (identity.kind === 'local' && options.channel === undefined && options.branch === undefined) {
    throw new UpgradeError(`${identity.name} is a local build installed by \`bun run install:local\` and has no release to upgrade from; run that again to update it, or give --channel or --branch to install a release beside it`)
  }
  const ownBranch = identity.kind === 'branch' && given.length === 0 ? identity.suffix : null
  if (options.branch !== undefined || ownBranch !== null) {
    const name = options.branch ?? ownBranch!
    const suffix = options.branch === undefined ? ownBranch! : branchSuffix(options.branch)
    const binaryName = `${STABLE_BINARY}-${suffix}`
    const tag = `${BRANCH_TAG_PREFIX}${suffix}`
    const found = await findTitledRelease(fetch, tag, userAgent, `branch build ${tag}`)
    return { ...found, label: `branch ${name}`, binaryName, self: binaryName === identity.name, neverDowngrade: null, branch: { name, suffix } }
  }
  const current = binaryChannel(identity, installed)
  const channel = options.channel ?? current
  const found = await findRelease(fetch, options.version, channel, userAgent)
  const self = identity.kind !== 'local' && (options.version !== undefined || channel === current || channelBinary(channel) === identity.name)
  return {
    ...found,
    label: `channel ${channel}`,
    binaryName: self ? identity.name : channelBinary(channel),
    self,
    neverDowngrade: !options.version && channel === current && channel !== 'dev' ? channel : null,
  }
}

function claimBranch(dir: string, branch: { name: string; suffix: string }, explicit: boolean): BranchManifest {
  const manifest = readManifest(dir)
  const owner = manifest[branch.suffix]
  if (explicit && owner !== undefined && owner !== branch.name) {
    throw new UpgradeError(`${STABLE_BINARY}-${branch.suffix} is already installed from branch '${owner}'; branch '${branch.name}' maps to the same name`)
  }
  return { ...manifest, [branch.suffix]: owner ?? branch.name }
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

export async function runUpgrade(options: UpgradeOptions = {}): Promise<number> {
  const out = options.out ?? ((line: string) => console.log(line))
  const err = options.err ?? ((line: string) => console.error(line))
  const fetch = options.fetch ?? globalThis.fetch
  const platform = options.platform ?? process.platform
  const installed = options.currentVersion ?? PACKAGE_VERSION
  const userAgent = `jobduck/${installed}`

  try {
    const { release, version: target, label, binaryName, self, neverDowngrade, branch } = await plan(options, fetch, installed, userAgent)
    if (options.check) {
      out(`current ${installed}`)
      out(`${options.version ? 'requested' : 'latest'} ${target}`)
      if (!options.version) out(label)
      return 0
    }
    if (self && target === installed) {
      out(`already up to date (${installed})`)
      return 0
    }
    const newer = compareVersions(target, installed) > 0
    if (self && neverDowngrade && !newer) {
      out(`current ${installed} is newer than the latest ${neverDowngrade} release ${target}; \`jobduck upgrade ${target}\` installs it anyway`)
      return 0
    }

    const name = assetName(platform, options.arch ?? process.arch)
    const execPath = options.execPath ?? defaultExecPath()
    const dir = dirname(execPath)
    const destination = self ? execPath : join(dir, `${binaryName}${platform === 'win32' ? '.exe' : ''}`)
    const manifest = branch ? claimBranch(dir, branch, options.branch !== undefined) : undefined
    const binary = release.assets.find((asset) => asset.name === name)
    const sumsAsset = release.assets.find((asset) => asset.name === CHECKSUMS_ASSET)
    if (!binary) throw new UpgradeError(`release ${release.tag_name} has no ${name}`)
    if (!sumsAsset) throw new UpgradeError(`release ${release.tag_name} has no ${CHECKSUMS_ASSET}`)

    const headers = { Accept: 'application/octet-stream', 'User-Agent': userAgent }
    const sums = await (await fetchOk(fetch, sumsAsset.browser_download_url, headers, CHECKSUMS_ASSET)).text()
    const expected = expectedChecksum(sums, name)
    if (!expected) throw new UpgradeError(`${CHECKSUMS_ASSET} has no line for ${name}; refusing to upgrade`)
    if (!self && existsSync(destination) && sha256(readFileSync(destination)) === expected) {
      out(`${binaryName} is already up to date (${target})`)
      return 0
    }

    const bytes = new Uint8Array(await (await fetchOk(fetch, binary.browser_download_url, headers, name)).arrayBuffer())
    const actual = sha256(bytes)
    if (actual !== expected) {
      throw new UpgradeError(`checksum mismatch for ${name} (expected ${expected}, got ${actual}); refusing to upgrade`)
    }

    swap(destination, bytes, platform)
    out(self ? `${newer ? 'upgraded' : 'downgraded'} ${installed} -> ${target}` : `installed ${binaryName} ${target} at ${destination}`)
    if (manifest) {
      writeManifest(dir, manifest)
      const home = options.home === undefined ? discoverHome() : options.home
      if (home && dropStoreCopy(storePath(home, binaryIdentity(join(dir, binaryName), {})))) {
        out(`dropped the ${binaryName} store copy; its next open copies the real store again`)
      }
    }
    if (!self) return 0
    try {
      const restarted = await (options.restartDashboard ?? restartRunningDashboard)()
      if (restarted) out(`restarted the dashboard at ${restarted.url} on ${target}`)
    } catch (error) {
      err(`could not restart the dashboard: ${error instanceof Error ? error.message : String(error)}; run jobduck dashboard --background to start it on the new build`)
    }
    return 0
  } catch (error) {
    err(`upgrade failed: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}
