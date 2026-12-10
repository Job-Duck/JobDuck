import { basename, dirname, join } from 'node:path'
import { type BinaryIdentity, STABLE_BINARY, assetName, binaryIdentity, executableName } from '../../engine/common/binary'
import type { FetchLike } from '../../engine/common/fetch'
import { PACKAGE_VERSION, discoverHome } from '../../engine/common/paths'
import { type BranchBuild, branchBinary, branchSuffix, claimBranch, writeManifest } from '../../engine/release/branch'
import { ReleaseError } from '../../engine/release/error'
import { BRANCH_TAG_PREFIX, type GithubClient, type Release, findRelease, findTitledRelease, userAgentFor } from '../../engine/release/github'
import { downloadVerified, holdsChecksum, locateBinary, swapBinary } from '../../engine/release/install'
import { type Channel, binaryChannel, channelBinary, compareVersions } from '../../engine/release/version'
import { type DashboardRecord, restartDashboard } from './dashboard'

export { CHANNELS, type Channel } from '../../engine/release/version'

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
  restartDashboard?: () => Promise<DashboardRecord | null>
  out?: (line: string) => void
  err?: (line: string) => void
}

const INSTALLED_BINARY = /^jobduck(\.exe)?$/i
const SIDE_BY_SIDE_BINARY = /^jobduck-/

function defaultExecPath(): string {
  const path = process.execPath
  if (!INSTALLED_BINARY.test(basename(path)) && !SIDE_BY_SIDE_BINARY.test(basename(path))) {
    throw new ReleaseError(`upgrade replaces the installed jobduck binary; this process runs under ${path}`)
  }
  return path
}

async function restartRunningDashboard(): Promise<DashboardRecord | null> {
  const home = discoverHome()
  return home === undefined ? null : restartDashboard(home)
}

interface Plan {
  release: Release
  version: string
  label: string
  binaryName: string
  self: boolean
  neverDowngrade: Channel | null
  branch?: BranchBuild
}

async function plan(options: UpgradeOptions, client: GithubClient, installed: string): Promise<Plan> {
  const given = [options.version, options.channel, options.branch].filter((value) => value !== undefined)
  if (given.length > 1) throw new ReleaseError('give only one of a version, --channel or --branch')
  const identity = options.binary ?? binaryIdentity()
  if (identity.kind === 'local' && options.channel === undefined && options.branch === undefined) {
    throw new ReleaseError(`${identity.name} is a local build installed by \`bun run install:local\` and has no release to upgrade from; run that again to update it, or give --channel or --branch to install a release beside it`)
  }
  const ownBranch = identity.kind === 'branch' && given.length === 0 ? identity.suffix : null
  if (options.branch !== undefined || ownBranch !== null) {
    const name = options.branch ?? ownBranch!
    const suffix = options.branch === undefined ? ownBranch! : branchSuffix(options.branch)
    const binaryName = branchBinary(suffix)
    const tag = `${BRANCH_TAG_PREFIX}${suffix}`
    const found = await findTitledRelease(client, tag, `branch build ${tag}`)
    return { ...found, label: `branch ${name}`, binaryName, self: binaryName === identity.name, neverDowngrade: null, branch: { name, suffix } }
  }
  const current = binaryChannel(identity, installed)
  const channel = options.channel ?? current
  const found = await findRelease(client, options.version, channel)
  const self = identity.kind !== 'local' && (options.version !== undefined || channel === current || channelBinary(channel) === identity.name)
  return {
    ...found,
    label: `channel ${channel}`,
    binaryName: self ? identity.name : channelBinary(channel),
    self,
    neverDowngrade: !options.version && channel === current && channel !== 'dev' ? channel : null,
  }
}

export async function runUpgrade(options: UpgradeOptions = {}): Promise<number> {
  const out = options.out ?? ((line: string) => console.log(line))
  const err = options.err ?? ((line: string) => console.error(line))
  const platform = options.platform ?? process.platform
  const installed = options.currentVersion ?? PACKAGE_VERSION
  const client: GithubClient = { fetch: options.fetch ?? globalThis.fetch, userAgent: userAgentFor(installed) }

  try {
    const { release, version: target, label, binaryName, self, neverDowngrade, branch } = await plan(options, client, installed)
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
      out(`current ${installed} is newer than the latest ${neverDowngrade} release ${target}; \`${STABLE_BINARY} upgrade ${target}\` installs it anyway`)
      return 0
    }

    const name = assetName(platform, options.arch ?? process.arch)
    const execPath = options.execPath ?? defaultExecPath()
    const dir = dirname(execPath)
    const destination = self ? execPath : join(dir, executableName(binaryName, platform))
    const manifest = branch ? claimBranch(dir, branch, options.branch !== undefined) : undefined
    const binary = await locateBinary(client, release, name)
    if (!self && holdsChecksum(destination, binary.checksum)) {
      out(`${binaryName} is already up to date (${target})`)
      return 0
    }

    swapBinary(destination, await downloadVerified(client, binary), platform)
    out(self ? `${newer ? 'upgraded' : 'downgraded'} ${installed} -> ${target}` : `installed ${binaryName} ${target} at ${destination}`)
    if (manifest) writeManifest(dir, manifest)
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
