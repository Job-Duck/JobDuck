import { existsSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { CvFile } from '../db/cvs'
import { sha256File } from '../onboarding/ledger'

export class CvFileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CvFileError'
  }
}

const isInside = (root: string, path: string) => {
  const rel = relative(root, path)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/** Hashes a CV file named relative to the workspace, refusing a path that leaves it or names no file. */
export function workspaceCvFile(workspace: string, path: string): CvFile {
  const outside = new CvFileError(`file_path ${path} is outside the workspace; give a path relative to it, e.g. cv/acme.pdf`)
  if (isAbsolute(path)) throw outside
  const root = resolve(workspace)
  const absolute = resolve(root, path)
  if (!isInside(root, absolute)) throw outside
  if (!existsSync(absolute) || !statSync(absolute).isFile()) throw new CvFileError(`file_path ${path} is not a file in the workspace`)
  if (!isInside(realpathSync(root), realpathSync(absolute))) throw outside
  return { path: relative(root, absolute).split(sep).join('/'), sha256: sha256File(absolute) }
}

export interface CvFileView extends CvFile {
  absolute_path: string
  exists: boolean
  /** Whether the file on disk still has the hash saved with the CV. */
  unchanged: boolean
}

export function cvFileView(workspace: string, file: CvFile): CvFileView {
  const absolute = resolve(workspace, file.path)
  const exists = existsSync(absolute) && statSync(absolute).isFile()
  return { ...file, absolute_path: absolute, exists, unchanged: exists && sha256File(absolute) === file.sha256 }
}
