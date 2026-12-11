import { existsSync, renameSync, rmSync } from 'node:fs'
import { basename } from 'node:path'

export const STABLE_BINARY = 'jobduck'
export const BINARY_NAME_ENV = 'JOBDUCK_BINARY_NAME'
export const LOCAL_SUFFIX = 'local'
/** The first release whose binaries read `settings.toml`; older ones read only the compatibility copy. */
export const FIRST_SETTINGS_TOML_VERSION = '0.2.0'

export const WINDOWS_PLATFORM: NodeJS.Platform = 'win32'
const WINDOWS_EXECUTABLE_EXTENSION = '.exe'
const SET_ASIDE_EXTENSION = '.old'

export const RELEASE_TARGETS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'windows-x64'] as const
export type ReleaseTarget = typeof RELEASE_TARGETS[number]

export const releaseAssetName = (target: ReleaseTarget): string =>
  `${STABLE_BINARY}-${target}${target.startsWith('windows-') ? WINDOWS_EXECUTABLE_EXTENSION : ''}`

export const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = { darwin: 'darwin', linux: 'linux', [WINDOWS_PLATFORM]: 'windows' }

export const executableName = (name: string, platform: NodeJS.Platform): string =>
  platform === WINDOWS_PLATFORM ? `${name}${WINDOWS_EXECUTABLE_EXTENSION}` : name

export function releaseTarget(platform: NodeJS.Platform, arch: string): ReleaseTarget | undefined {
  const target = `${OS_NAMES[platform] ?? platform}-${arch}`
  return (RELEASE_TARGETS as readonly string[]).includes(target) ? target as ReleaseTarget : undefined
}

export function assetName(platform: NodeJS.Platform, arch: string): string {
  const target = releaseTarget(platform, arch)
  if (target === undefined) throw new Error(`no jobduck release for ${platform}-${arch}`)
  return releaseAssetName(target)
}

/** Windows cannot replace or delete a running program, but it can rename one: moves `path` to `path.old`, replacing an earlier one. */
export function setAside(path: string): string {
  const old = `${path}${SET_ASIDE_EXTENSION}`
  rmSync(old, { force: true })
  if (existsSync(path)) renameSync(path, old)
  return old
}

export const CHECKSUMS_ASSET = 'SHA256SUMS'
const CHECKSUM_LINE = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/

export function expectedChecksum(sums: string, name: string): string | undefined {
  for (const line of sums.split(/\r?\n/)) {
    const match = CHECKSUM_LINE.exec(line)
    if (match && match[2] === name) return match[1]!.toLowerCase()
  }
  return undefined
}

export const RESERVED_SUFFIXES: readonly string[] = ['rc', 'dev', LOCAL_SUFFIX, ...RELEASE_TARGETS]

export type BinaryKind = 'stable' | 'rc' | 'dev' | 'local' | 'branch'

export interface BinaryIdentity {
  name: string
  kind: BinaryKind
  suffix: string | null
}

const BINARY_NAME = /^jobduck(?:-([A-Za-z0-9][A-Za-z0-9._-]*))?$/
const CHANNEL_SUFFIXES: Readonly<Record<string, BinaryKind>> = { rc: 'rc', dev: 'dev', [LOCAL_SUFFIX]: 'local' }

/** The names a stable, rc, dev or local build installs as, side by side. */
export const CHANNEL_BINARIES: readonly string[] = [STABLE_BINARY, ...Object.keys(CHANNEL_SUFFIXES).map((suffix) => `${STABLE_BINARY}-${suffix}`)]

function identityOf(name: string): BinaryIdentity | undefined {
  const match = BINARY_NAME.exec(name)
  if (!match) return undefined
  const suffix = match[1]?.toLowerCase()
  if (suffix === undefined || (RELEASE_TARGETS as readonly string[]).includes(suffix)) return { name: STABLE_BINARY, kind: 'stable', suffix: null }
  return { name: `${STABLE_BINARY}-${suffix}`, kind: CHANNEL_SUFFIXES[suffix] ?? 'branch', suffix }
}

export function binaryIdentity(execPath = process.execPath, env: NodeJS.ProcessEnv = process.env): BinaryIdentity {
  const override = env[BINARY_NAME_ENV]
  if (override !== undefined && override !== '') {
    const identity = identityOf(override)
    if (!identity) throw new Error(`${BINARY_NAME_ENV} must be jobduck or jobduck-<suffix> (letters, digits, '.', '_', '-'), got '${override}'`)
    return identity
  }
  return identityOf(basename(execPath).replace(/\.exe$/i, '')) ?? identityOf(STABLE_BINARY)!
}

