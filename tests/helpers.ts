import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type Db, openDb } from '../src/engine/db/client'
import { migrate } from '../src/engine/db/migrate'
import { dbPath } from '../src/engine/common/paths'
import { recordMailThreads } from '../src/engine/db/mail-threads'
import { MAIL_SORT_COUNT_KEYS, type MailSortCounts, readSortMailOutcome } from '../src/engine/mail/sort-mail'

export interface Sandbox {
  root: string
  home: string
  workspace: string
  userHome: string
  cleanup(): void
}

export function sandbox(): Sandbox {
  const root = mkdtempSync(join(tmpdir(), 'jobduck-test-'))
  const home = join(root, 'jobduck-home')
  const workspace = join(root, 'workspace')
  const userHome = join(root, 'user-home')
  mkdirSync(workspace)
  mkdirSync(userHome)
  const restoreEnv = preserveEnv('JOBDUCK_HOME')
  process.env.JOBDUCK_HOME = home
  const cleanup = () => {
    restoreEnv()
    rmSync(root, { recursive: true, force: true })
  }
  return { root, home, workspace, userHome, cleanup }
}

export function preserveEnv(...names: string[]): () => void {
  const saved = names.map((name) => [name, process.env[name]] as const)
  let restored = false
  return () => {
    if (restored) return
    restored = true
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}

export function migratedDb(home: string): Db {
  mkdirSync(home, { recursive: true })
  const db = openDb(dbPath(home))
  migrate(db)
  return db
}

export function closeWithoutWalFiles(db: Db, home: string): string {
  const path = dbPath(home)
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  db.close()
  const closed = `${path}.closed`
  renameSync(path, closed)
  copyFileSync(closed, path)
  for (const stale of [closed, `${path}-shm`, `${path}-wal`]) rmSync(stale, { force: true })
  return path
}

export function snapshot(dir: string): Record<string, string> {
  const files: Record<string, string> = {}
  const walk = (current: string) => {
    for (const name of readdirSync(current)) {
      const path = join(current, name)
      if (statSync(path).isDirectory()) {
        files[`${path}/`] = ''
        walk(path)
      } else {
        files[path] = readFileSync(path, 'utf8')
      }
    }
  }
  walk(dir)
  return files
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- decoded JSON whose shape is exactly what each test's assertions check
export type Json = any

export function omit<T extends object, K extends keyof T>(value: T, keys: readonly K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key as K))) as Omit<T, K>
}

/** The text a fake host's stdout reports: each stream-json result event's result, else the raw line. */
function reportedText(stdout: string): string {
  return stdout.split('\n').map((line) => {
    try {
      const event = JSON.parse(line) as { type?: unknown; result?: unknown } | null
      return event?.type === 'result' && typeof event.result === 'string' ? event.result : line
    } catch {
      return line
    }
  }).join('\n')
}

/** A full set of sort counts: the ones given, and 0 for every other result. */
export const sortCounts = (counts: Partial<MailSortCounts>): MailSortCounts =>
  ({ ...Object.fromEntries(MAIL_SORT_COUNT_KEYS.map((key) => [key, 0])), ...counts }) as MailSortCounts

/**
 * Plays a faithful sort-mail agent: records one thread per counted result for the sort in flight, so the run's
 * cross-check against the reported counts holds. `counts` overrides what is recorded.
 */
export function recordReportedThreads(home: string | undefined, stdout: string, counts?: MailSortCounts): void {
  if (home === undefined) throw new Error('the fake host got no JOBDUCK_HOME')
  const reported = readSortMailOutcome(reportedText(stdout))
  const recorded = counts ?? (reported.outcome === 'sorted' ? reported : null)
  if (recorded === null) return
  const db = migratedDb(home)
  try {
    const open = db.prepare('SELECT id FROM mail_sorts WHERE finished_at IS NULL ORDER BY id DESC LIMIT 1').get() as { id: number } | null
    if (!open) return
    const rows = MAIL_SORT_COUNT_KEYS.flatMap((result) => Array.from({ length: recorded[result] }, (_, n) => ({
      thread_id: `t-${open.id}-${result}-${n}`,
      latest_message_id: `m-${n}`,
      result,
      reason: result === 'untouched' ? 'not_job_mail' : null,
      body_read: true,
    })))
    if (rows.length > 0) recordMailThreads(db, open.id, rows)
  } finally {
    db.close()
  }
}

/** The [network] accounts a home holds until the user sets them. */
export const NO_NETWORK_ACCOUNTS = { mail_account: '', linkedin_account: '', x_account: '' } as const

/** The `[track] mail_account` a test sets so Sort Mail is allowed to start. */
export const TEST_MAIL_ACCOUNT = 'you@example.com'
