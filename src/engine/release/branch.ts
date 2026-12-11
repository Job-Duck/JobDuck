import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { RESERVED_SUFFIXES, STABLE_BINARY } from '../common/binary'
import { ReleaseError } from './error'

export const BRANCH_MANIFEST = 'jobduck-branches.json'

const BINARY_SUFFIX = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const JSON_INDENT = 2

export interface BranchBuild {
  name: string
  suffix: string
}

export type BranchManifest = Record<string, string>

export function branchSuffix(branch: string): string {
  const suffix = branch.trim().replaceAll('/', '-').toLowerCase()
  if (!BINARY_SUFFIX.test(suffix)) {
    throw new ReleaseError(`branch '${branch}' does not give a binary name: use letters, digits, '.', '_', '-' and '/'`)
  }
  if (RESERVED_SUFFIXES.includes(suffix)) throw new ReleaseError(`branch '${branch}' would install as jobduck-${suffix}, a name Job Duck keeps for itself`)
  return suffix
}

export const branchBinary = (suffix: string): string => `${STABLE_BINARY}-${suffix}`

function readManifest(dir: string): BranchManifest {
  const path = join(dir, BRANCH_MANIFEST)
  if (!existsSync(path)) return {}
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new ReleaseError(`${path} is not a JSON object of binary suffix to branch`)
  return parsed as BranchManifest
}

export function writeManifest(dir: string, manifest: BranchManifest): void {
  writeFileSync(join(dir, BRANCH_MANIFEST), `${JSON.stringify(manifest, null, JSON_INDENT)}\n`)
}

/** The manifest with `branch` recorded; an explicit request refuses a suffix another branch already installed. */
export function claimBranch(dir: string, branch: BranchBuild, explicit: boolean): BranchManifest {
  const manifest = readManifest(dir)
  const owner = manifest[branch.suffix]
  if (explicit && owner !== undefined && owner !== branch.name) {
    throw new ReleaseError(`${branchBinary(branch.suffix)} is already installed from branch '${owner}'; branch '${branch.name}' maps to the same name`)
  }
  return { ...manifest, [branch.suffix]: owner ?? branch.name }
}
