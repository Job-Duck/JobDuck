import { existsSync } from 'node:fs'
import { type Db, openDb } from '../../engine/db/client'
import { ISO_DATE_LENGTH } from '../../engine/db/dates'
import { migrate } from '../../engine/db/migrate'
import { NoHomeError, dbPath, discoverHome, resolveWorkspace } from '../../engine/common/paths'
import type { FetchLike } from '../../engine/sync/client'
import { MATCH_KINDS, type SyncRow, type SyncRun, type SyncTotals, syncConfig, syncOnce } from '../../engine/sync/run'

export interface SyncOptions {
  dryRun?: boolean
  json?: boolean
  home?: string
  workspace?: string
  fetch?: FetchLike
  out?: (line: string) => void
  err?: (line: string) => void
}

const SETUP_HINT = 'jobduck sync is not configured: turn on the track module and set [track] sync_url and sync_token '
  + '(ask your agent to run the setup skill with --module track).'

function describe(row: SyncRow, dryRun: boolean): string {
  if (row.result === 'known') return 'already stored'
  if (row.result === 'failed') return `failed: ${row.error}`
  const kind = row.kind === 'rejection' ? '' : `${row.kind}: `
  if (row.result === 'matched') return `${kind}${dryRun ? 'would match' : 'matched'} #${row.applicationId} (${row.matchedBy})`
  if (row.result === 'awaiting_confirm') {
    return `${kind}${dryRun ? 'would await confirm on' : 'awaiting confirm on'} #${row.applicationId} (${row.matchedBy})`
  }
  const ids = (row.candidates ?? []).map((candidate) => `#${candidate.application_id}`).join(', ')
  return `${kind}${dryRun ? 'would need a match' : 'needs a match'}${ids ? ` (candidates ${ids})` : ''}`
}

const TRUNCATED_COLUMNS = 3
const MAX_COLUMN_WIDTH = 40

function printTable(rows: SyncRow[], totals: SyncTotals, dryRun: boolean, out: (line: string) => void) {
  const table = rows.map((row) => [row.receivedAt.slice(0, ISO_DATE_LENGTH), row.company ?? '?', row.title ?? '', describe(row, dryRun)])
  const widths = Array.from({ length: TRUNCATED_COLUMNS }, (_, i) =>
    Math.min(MAX_COLUMN_WIDTH, Math.max(0, ...table.map((cells) => cells[i]!.length))))
  const cell = (value: string, width: number) => (value.length > width ? `${value.slice(0, width - 1)}…` : value.padEnd(width))
  for (const cells of table) out(`${cells.slice(0, TRUNCATED_COLUMNS).map((value, i) => cell(value, widths[i]!)).join('  ')}  ${cells[TRUNCATED_COLUMNS]}`)
  const kinds = MATCH_KINDS.map((kind) => `${kind} ${totals.matched[kind]}`).join(', ')
  const failed = totals.failed > 0 ? ` / failed ${totals.failed}` : ''
  out(`fetched ${totals.fetched} / matched ${totals.matched.total} (${kinds}) / needs_match ${totals.needs_match} / known ${totals.known}`
    + ` / awaiting_confirm ${totals.awaiting_confirm}${failed}`)
}

function openForPlan(home: string): Db | null {
  const path = dbPath(home)
  return existsSync(path) ? openDb(path, { readonly: true }) : null
}

function openForStore(home: string): Db {
  const db = openDb(dbPath(home))
  try {
    migrate(db)
  } catch (error) {
    db.close()
    throw error
  }
  return db
}

export async function runSync(options: SyncOptions = {}): Promise<number> {
  const out = options.out ?? ((line: string) => console.log(line))
  const err = options.err ?? ((line: string) => console.error(line))
  const workspace = resolveWorkspace(options.workspace ?? process.cwd())
  const home = options.home ?? discoverHome(workspace)
  if (home === undefined) {
    err(new NoHomeError(workspace).message)
    return 1
  }
  const dryRun = options.dryRun ?? false

  const config = syncConfig(home)
  if (config === null) {
    err(SETUP_HINT)
    return 2
  }

  let run: SyncRun
  try {
    run = await syncOnce(() => (dryRun ? openForPlan(home) : openForStore(home)), config, { dryRun, fetch: options.fetch, err })
  } catch (error) {
    err(error instanceof Error ? error.message : String(error))
    return 1
  }

  const { scriptVersion, rows, totals, acked } = run
  if (options.json) {
    out(JSON.stringify({ dryRun, scriptVersion, outcomes: rows, totals, acked }, null, 2))
  } else {
    if (dryRun) out('Dry run: nothing stored or acknowledged.')
    printTable(rows, totals, dryRun, out)
  }
  return run.errors.length > 0 ? 1 : 0
}
