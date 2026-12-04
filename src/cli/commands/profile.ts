import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { writePrivateFile } from '../../engine/common/files'
import { type Db, openDb } from '../../engine/db/client'
import { migrate } from '../../engine/db/migrate'
import { importLegacyProfile } from '../../engine/db/profile-migration'
import { answeredProfile, changedFieldKeys, writeProfileFields } from '../../engine/db/profile-store'
import { NoHomeError, dbPath, discoverHome, resolveWorkspace } from '../../engine/common/paths'

const JSON_INDENT = 2

export interface ProfileCommandOptions {
  home?: string
  workspace?: string
  out?: (line: string) => void
  err?: (line: string) => void
}

export interface ProfileExportOptions extends ProfileCommandOptions {
  file?: string
}

export interface ProfileImportOptions extends ProfileCommandOptions {
  file: string
}

function withProfileDb(options: ProfileCommandOptions, fn: (db: Db) => void): number {
  const err = options.err ?? ((line: string) => console.error(line))
  const workspace = resolveWorkspace(options.workspace ?? process.cwd())
  const home = options.home ?? discoverHome(workspace)
  if (home === undefined) {
    err(new NoHomeError(workspace).message)
    return 1
  }
  const db = openDb(dbPath(home))
  try {
    migrate(db)
    importLegacyProfile(db, home)
    fn(db)
    return 0
  } catch (error) {
    err(error instanceof Error ? error.message : String(error))
    return 1
  } finally {
    db.close()
  }
}

export function runProfileExport(options: ProfileExportOptions = {}): number {
  const out = options.out ?? ((line: string) => console.log(line))
  return withProfileDb(options, (db) => {
    const answered = answeredProfile(db)
    const json = JSON.stringify(answered, null, JSON_INDENT)
    if (options.file === undefined) {
      out(json)
      return
    }
    const path = resolve(options.file)
    writePrivateFile(path, `${json}\n`)
    out(`wrote ${changedFieldKeys(answered).length} field(s) to ${path}`)
  })
}

function readJson(file: string): Record<string, unknown> {
  const path = resolve(file)
  if (!existsSync(path)) throw new Error(`${path} does not exist`)
  let value: unknown
  try {
    value = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new Error(`${path} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${path} must hold a JSON object of profile fields`)
  }
  return value as Record<string, unknown>
}

export function runProfileImport(options: ProfileImportOptions): number {
  const out = options.out ?? ((line: string) => console.log(line))
  return withProfileDb(options, (db) => {
    const fields = readJson(options.file)
    writeProfileFields(db, { fields })
    const written = changedFieldKeys(fields)
    out(`imported ${written.length} field(s): ${written.join(', ')}`)
  })
}
