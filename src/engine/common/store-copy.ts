import { Database } from 'bun:sqlite'
import { chmodSync, existsSync, linkSync, mkdirSync, rmSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { DASHBOARD_STATE_FILE, IMPORTS_FILE, PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from './paths'

export function copyStoreOnce(real: string, copy: string): boolean {
  if (existsSync(copy) || !existsSync(real)) return false
  mkdirSync(dirname(copy), { recursive: true, mode: PRIVATE_DIR_MODE })
  const staging = `${copy}.${process.pid}.${Date.now()}.tmp`
  try {
    const source = new Database(real, { readonly: true })
    try {
      source.run('VACUUM INTO ?', [staging])
    } finally {
      source.close()
    }
    chmodSync(staging, PRIVATE_FILE_MODE)
    try {
      linkSync(staging, copy)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      return false
    }
    return true
  } finally {
    rmSync(staging, { force: true })
  }
}

export const storeCopySidecar = (copy: string, file: string): string =>
  join(dirname(copy), `${basename(copy, extname(copy))}.${file}`)

export const storeCopyFiles = (copy: string): string[] => [
  copy, `${copy}-wal`, `${copy}-shm`, ...[DASHBOARD_STATE_FILE, IMPORTS_FILE].map((file) => storeCopySidecar(copy, file)),
]

export function dropStoreCopy(copy: string): boolean {
  const existed = existsSync(copy)
  for (const path of storeCopyFiles(copy)) rmSync(path, { force: true })
  return existed
}
