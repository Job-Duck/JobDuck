import { basename } from 'node:path'

export const STABLE_BINARY = 'jobduck'
export const BINARY_NAME_ENV = 'JOBDUCK_BINARY_NAME'
export const LOCAL_SUFFIX = 'local'

export const RELEASE_TARGETS = ['darwin-arm64', 'darwin-x64', 'linux-x64', 'linux-arm64', 'windows-x64'] as const
export type ReleaseTarget = typeof RELEASE_TARGETS[number]

export const releaseAssetName = (target: ReleaseTarget): string =>
  `${STABLE_BINARY}-${target}${target.startsWith('windows-') ? '.exe' : ''}`

export const RESERVED_SUFFIXES: readonly string[] = ['rc', 'dev', LOCAL_SUFFIX, ...RELEASE_TARGETS]

export type BinaryKind = 'stable' | 'rc' | 'dev' | 'local' | 'branch'

export interface BinaryIdentity {
  name: string
  kind: BinaryKind
  suffix: string | null
}

const BINARY_NAME = /^jobduck(?:-([A-Za-z0-9][A-Za-z0-9._-]*))?$/
const CHANNEL_SUFFIXES: Readonly<Record<string, BinaryKind>> = { rc: 'rc', dev: 'dev', [LOCAL_SUFFIX]: 'local' }

function identityOf(name: string): BinaryIdentity | undefined {
  const match = BINARY_NAME.exec(name)
  if (!match) return undefined
  const suffix = match[1] ?? null
  if (suffix === null) return { name, kind: 'stable', suffix }
  if ((RELEASE_TARGETS as readonly string[]).includes(suffix)) return { name: STABLE_BINARY, kind: 'stable', suffix: null }
  return { name, kind: CHANNEL_SUFFIXES[suffix] ?? 'branch', suffix }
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

export const opensStoreCopy = (identity: BinaryIdentity): boolean => identity.kind === 'local' || identity.kind === 'branch'
