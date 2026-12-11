import { type BinaryIdentity, STABLE_BINARY } from '../common/binary'
import { ReleaseError } from './error'

export const CHANNELS = ['stable', 'rc', 'dev'] as const
export type Channel = typeof CHANNELS[number]

export interface Version {
  core: [number, number, number]
  pre: string[]
}

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/
const NUMERIC_IDENTIFIER = /^\d+$/
const TAG_PREFIX = /^v/
const DEV_PRERELEASE = 'dev'

export function parseVersion(text: string): Version | undefined {
  const match = SEMVER.exec(text.trim())
  if (!match) return undefined
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ? match[4].split('.') : [] }
}

export const versionOfTag = (tag: string): string => tag.replace(TAG_PREFIX, '')

export const tagOfVersion = (version: string): string => `v${versionOfTag(version)}`

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a)
  const right = parseVersion(b)
  if (!left || !right) throw new ReleaseError(`cannot compare versions ${a} and ${b}`)
  for (let i = 0; i < left.core.length; i++) {
    if (left.core[i] !== right.core[i]) return left.core[i]! - right.core[i]!
  }
  if (!left.pre.length || !right.pre.length) return right.pre.length - left.pre.length
  for (let i = 0; i < Math.max(left.pre.length, right.pre.length); i++) {
    const x = left.pre[i]
    const y = right.pre[i]
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1
    if (x === y) continue
    const xNum = NUMERIC_IDENTIFIER.test(x)
    const yNum = NUMERIC_IDENTIFIER.test(y)
    if (xNum && yNum) return Number(x) - Number(y)
    if (xNum !== yNum) return xNum ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

export function channelOf(version: string): Channel {
  const pre = parseVersion(version)?.pre ?? []
  if (pre[0] === DEV_PRERELEASE) return 'dev'
  return pre.length ? 'rc' : 'stable'
}

export function binaryChannel(identity: BinaryIdentity, installed: string): Channel {
  return identity.kind === 'rc' || identity.kind === 'dev' ? identity.kind : channelOf(installed)
}

export const channelBinary = (channel: Channel): string => channel === 'stable' ? STABLE_BINARY : `${STABLE_BINARY}-${channel}`
