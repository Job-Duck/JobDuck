import { createHash } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { CHECKSUMS_ASSET, WINDOWS_PLATFORM, expectedChecksum, setAside } from '../common/binary'
import { EXECUTABLE_FILE_MODE } from '../common/paths'
import { ReleaseError } from './error'
import { type GithubClient, type Release, type ReleaseAsset, downloadAsset } from './github'

const NEW_EXTENSION = '.new'

export const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

export const holdsChecksum = (path: string, checksum: string): boolean => existsSync(path) && sha256(readFileSync(path)) === checksum

export interface ReleaseBinary {
  name: string
  asset: ReleaseAsset
  checksum: string
}

/** Finds `name` in the release and its SHA-256 in the release's SHA256SUMS. */
export async function locateBinary(client: GithubClient, release: Release, name: string): Promise<ReleaseBinary> {
  const asset = release.assets.find((candidate) => candidate.name === name)
  const sumsAsset = release.assets.find((candidate) => candidate.name === CHECKSUMS_ASSET)
  if (!asset) throw new ReleaseError(`release ${release.tag_name} has no ${name}`)
  if (!sumsAsset) throw new ReleaseError(`release ${release.tag_name} has no ${CHECKSUMS_ASSET}`)
  const sums = await (await downloadAsset(client, sumsAsset, CHECKSUMS_ASSET)).text()
  const checksum = expectedChecksum(sums, name)
  if (!checksum) throw new ReleaseError(`${CHECKSUMS_ASSET} has no line for ${name}; refusing to upgrade`)
  return { name, asset, checksum }
}

export async function downloadVerified(client: GithubClient, binary: ReleaseBinary): Promise<Uint8Array> {
  const bytes = new Uint8Array(await (await downloadAsset(client, binary.asset, binary.name)).arrayBuffer())
  const actual = sha256(bytes)
  if (actual !== binary.checksum) {
    throw new ReleaseError(`checksum mismatch for ${binary.name} (expected ${binary.checksum}, got ${actual}); refusing to upgrade`)
  }
  return bytes
}

/** Writes `bytes` beside `destination` and renames them over it, so a failed write never leaves a half-written binary. */
export function swapBinary(destination: string, bytes: Uint8Array, platform: NodeJS.Platform): void {
  const next = `${destination}${NEW_EXTENSION}`
  writeFileSync(next, bytes, { mode: EXECUTABLE_FILE_MODE })
  chmodSync(next, EXECUTABLE_FILE_MODE)
  try {
    if (platform === WINDOWS_PLATFORM) setAside(destination)
    renameSync(next, destination)
  } catch (error) {
    rmSync(next, { force: true })
    throw error
  }
}
