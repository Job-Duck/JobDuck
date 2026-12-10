import { chmodSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { MIGRATIONS } from '../common/assets'
import { BACKUPS_DIR, PRIVATE_DIR_MODE, PRIVATE_FILE_MODE, storePath } from '../common/paths'
import { type Db, nowIso, one, openDb, transaction } from './client'
import { syncCvStore } from './cvs'
import { syncProfileSkills } from './profile-skills'
import { readProfile } from './profile-store'

export interface Migration {
  version: number
  name: string
  sql: string
}

export function loadMigrations(files: { name: string; sql: string }[] = MIGRATIONS): Migration[] {
  return files
    .map(({ name, sql }) => ({ name, sql, match: /^(\d+)_.+\.sql$/.exec(name) }))
    .filter((entry): entry is { name: string; sql: string; match: RegExpExecArray } => entry.match !== null)
    .map(({ name, sql, match }) => ({ version: Number(match[1]), name, sql }))
    .sort((a, b) => a.version - b.version)
}

function hasMigrationsTable(db: Db): boolean {
  return one(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")) !== undefined
}

export function currentVersion(db: Db): number {
  if (!hasMigrationsTable(db)) return 0
  return one<{ v: number | null }>(db.prepare('SELECT MAX(version) AS v FROM schema_migrations'))?.v ?? 0
}

export function recordedVersions(db: Db): Set<number> {
  if (!hasMigrationsTable(db)) return new Set()
  const rows = db.prepare('SELECT version FROM schema_migrations').all() as { version: number }[]
  return new Set(rows.map((row) => row.version))
}

export function pendingMigrations(db: Db | null, migrations = loadMigrations()): Migration[] {
  const recorded = db ? recordedVersions(db) : new Set<number>()
  const buildLatest = Math.max(0, ...migrations.map((m) => m.version))
  const storeAhead = [...recorded].some((version) => version > buildLatest)
  if (storeAhead) return []
  return migrations.filter((m) => !recorded.has(m.version)).sort((a, b) => a.version - b.version)
}

export const FOREIGN_KEYS_OFF = '-- jobduck:foreign_keys=off'

export const runsWithForeignKeysOff = (migration: Migration) => migration.sql.split('\n', 1)[0]?.trim() === FOREIGN_KEYS_OFF

function apply(db: Db, migration: Migration): void {
  db.exec(migration.sql)
  db.prepare('INSERT INTO schema_migrations (version, applied_at, name) VALUES (?, ?, ?)')
    .run(migration.version, nowIso(), migration.name)
}

function applyWithForeignKeysOff(db: Db, migration: Migration): void {
  if (db.inTransaction) {
    throw new Error(`migration ${migration.name} needs foreign keys off, which SQLite ignores inside a transaction; `
      + 'run migrate() outside one')
  }
  db.exec('PRAGMA foreign_keys = OFF')
  try {
    transaction(db, () => {
      apply(db, migration)
      const violations = db.prepare('PRAGMA foreign_key_check').all()
      if (violations.length > 0) {
        throw new Error(`migration ${migration.name} broke ${violations.length} foreign key(s): ${JSON.stringify(violations)}`)
      }
    })
  } finally {
    db.exec('PRAGMA foreign_keys = ON')
  }
}

export class MigrationMismatchError extends Error {
  constructor(readonly version: number, readonly storeName: string, readonly buildName: string) {
    super(`The store's migration ${version} is ${storeName}, but this build's migration ${version} is ${buildName}; `
      + 'they come from different branches, so the store was left unchanged. Open it with the build that wrote it.')
    this.name = 'MigrationMismatchError'
  }
}

export class MigrationFailedError extends Error {
  constructor(readonly migration: string, readonly snapshot: string | undefined, override readonly cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    const restore = snapshot === undefined ? '' : `; the store before migrating is saved at ${snapshot}`
    super(`migration ${migration} failed: ${reason}${restore}`)
    this.name = 'MigrationFailedError'
  }
}

function ensureMigrationsTable(db: Db): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)')
  const hasName = one(db.prepare("SELECT 1 AS ok FROM pragma_table_info('schema_migrations') WHERE name = 'name'")) !== undefined
  if (!hasName) db.exec('ALTER TABLE schema_migrations ADD COLUMN name TEXT')
}

function refuseMismatch(db: Db, migrations: Migration[]): void {
  const recorded = db.prepare('SELECT version, name FROM schema_migrations WHERE name IS NOT NULL').all() as
    { version: number; name: string }[]
  const byVersion = new Map(migrations.map((m) => [m.version, m.name]))
  for (const { version, name } of recorded) {
    const buildName = byVersion.get(version)
    if (buildName !== undefined && buildName !== name) throw new MigrationMismatchError(version, name, buildName)
  }
}

function fillMissingNames(db: Db, migrations: Migration[]): void {
  const update = db.prepare('UPDATE schema_migrations SET name = ? WHERE version = ? AND name IS NULL')
  transaction(db, () => {
    for (const migration of migrations) update.run(migration.name, migration.version)
  })
}

function storeFile(db: Db): string | undefined {
  const main = one<{ file: string }>(db.prepare("SELECT file FROM pragma_database_list WHERE name = 'main'"))
  return main?.file ? main.file : undefined
}

const fileSafeTimestamp = () => nowIso().replace(/[:.]/g, '-')

export function snapshotStore(db: Db, from: number, to: number): string | undefined {
  const file = storeFile(db)
  if (file === undefined) return undefined
  if (db.inTransaction) {
    throw new Error('migrate() snapshots the store first, which SQLite cannot do inside a transaction; run migrate() outside one')
  }
  const folder = join(dirname(file), BACKUPS_DIR)
  mkdirSync(folder, { recursive: true, mode: PRIVATE_DIR_MODE })
  const snapshot = join(folder, `jobduck-${fileSafeTimestamp()}-m${from}-to-m${to}.db`)
  db.prepare('VACUUM INTO ?').run(snapshot)
  chmodSync(snapshot, PRIVATE_FILE_MODE)
  return snapshot
}

const CV_STORE_TABLE = 'cv_seals'
const PROFILE_SKILLS_TABLE = 'profile_skills'

const hasTable = (db: Db, name: string) =>
  one(db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?"), name) !== undefined

export function migrate(db: Db, migrations = loadMigrations()): number[] {
  const applied = applyPending(db, migrations)
  if (hasTable(db, PROFILE_SKILLS_TABLE)) syncProfileSkills(db, () => readProfile(db).profile.skills)
  if (hasTable(db, CV_STORE_TABLE)) syncCvStore(db)
  return applied
}

function applyPending(db: Db, migrations: Migration[]): number[] {
  ensureMigrationsTable(db)
  refuseMismatch(db, migrations)
  fillMissingNames(db, migrations)
  const pending = pendingMigrations(db, migrations)
  if (pending.length === 0) return []
  const from = currentVersion(db)
  const snapshot = from === 0 ? undefined : snapshotStore(db, from, pending.at(-1)!.version)
  const applied: number[] = []
  for (const migration of pending) {
    try {
      if (runsWithForeignKeysOff(migration)) applyWithForeignKeysOff(db, migration)
      else transaction(db, () => apply(db, migration))
    } catch (error) {
      throw new MigrationFailedError(migration.name, snapshot, error)
    }
    applied.push(migration.version)
  }
  return applied
}

/** Opens the home's store, creating the home when missing, and brings its schema up to date. */
export function openMigratedStore(home: string): Db {
  mkdirSync(home, { recursive: true, mode: PRIVATE_DIR_MODE })
  const db = openDb(storePath(home))
  try {
    migrate(db)
  } catch (error) {
    db.close()
    throw error
  }
  return db
}
