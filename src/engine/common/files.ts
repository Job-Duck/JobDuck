import { createHash } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'
import { PRIVATE_FILE_MODE } from './paths'

export { parseOrExplain } from './zod'

export class RevisionConflict extends Error {}

const REVISION_LENGTH = 16

export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex')

export const revisionOf = (text: string) => sha256Hex(text).slice(0, REVISION_LENGTH)

export function readOr(path: string, fallback: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8') : fallback
}

export function readIfExists(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return undefined
    throw error
  }
}

export function isInside(root: string, path: string, { includeRoot = true } = {}): boolean {
  const rel = relative(root, path)
  if (rel === '') return includeRoot
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

export function checkRevision(file: string, text: string, revision: string | undefined): void {
  if (revision !== undefined && revision !== revisionOf(text)) {
    throw new RevisionConflict(`${file} changed since it was loaded; reload to see the latest version`)
  }
}

export function writePrivateFile(path: string, content: string | Uint8Array): void {
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, content, { mode: PRIVATE_FILE_MODE })
  chmodSync(temp, PRIVATE_FILE_MODE)
  renameSync(temp, path)
}
