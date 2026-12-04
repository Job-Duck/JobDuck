import { loadPermissions } from '../permissions/permissions'
import { getApplication, isTerminal } from '../db/applications'
import { type Db, nowIso, transaction } from '../db/client'
import {
  type LiveApplication, type OutcomeKind, applyOutcomeMatch, findOutcomeByMessageId, insertOutcome, isSignalKind,
  listLiveApplicationsForMatching, markSynced, setNeedsMatch,
} from '../db/outcomes'
import { permissionsPath } from '../common/paths'
import {
  type FetchLike, type InvalidOutcome, SyncAuthError, type SyncClient, type SyncOutcome, createSyncClient,
} from './client'
import { type MatchDecision, type MatchKind, type ScoredCandidate, markerId, matchOutcome as decideMatch } from './match'

export type SyncResultKind = 'matched' | 'awaiting_confirm' | 'needs_match' | 'known' | 'failed'

export interface SyncRow {
  messageId: string
  receivedAt: string
  company: string | null
  title: string | null
  kind: OutcomeKind
  scheduledAt?: string
  result: SyncResultKind
  matchedBy?: MatchKind
  applicationId?: number
  candidates?: ScoredCandidate[]
  error?: string
}

export interface SyncTotals {
  fetched: number
  matched: Record<MatchKind, number> & { total: number }
  awaiting_confirm: number
  needs_match: number
  known: number
  failed: number
}

export const MATCH_KINDS: MatchKind[] = ['marker', 'url', 'ref', 'company_title']

export interface SyncConfig {
  url: string
  token: string
  autoApply: boolean
}

/** The `[track]` sync settings, or null when the track module is off or `sync_url` / `sync_token` is empty. */
export function syncConfig(home: string): SyncConfig | null {
  try {
    const permissions = loadPermissions(permissionsPath(home))
    const { sync_url: url, sync_token: token, auto_apply_interview_signals: autoApply } = permissions.track
    if (!permissions.modules.track || !url.trim() || !token.trim()) return null
    return { url: url.trim(), token: token.trim(), autoApply }
  } catch {
    return null
  }
}

const kindOf = (outcome: SyncOutcome): OutcomeKind => outcome.kind ?? 'rejection'

function baseRow(outcome: SyncOutcome): Omit<SyncRow, 'result'> {
  const base = {
    messageId: outcome.messageId, receivedAt: outcome.receivedAt, company: outcome.company ?? null,
    title: outcome.title ?? null, kind: kindOf(outcome),
  }
  return outcome.scheduledAt ? { ...base, scheduledAt: outcome.scheduledAt } : base
}

const invalidRow = (entry: InvalidOutcome): SyncRow => ({
  messageId: entry.messageId, receivedAt: entry.receivedAt, company: null, title: null, kind: 'rejection',
  result: 'failed', error: entry.error,
})

function decide(db: Db | null, outcome: SyncOutcome, live: LiveApplication[]): MatchDecision {
  const marker = markerId(outcome.applicationId)
  const markerApp = db !== null && marker !== null ? getApplication(db, marker) : undefined
  if (markerApp && isTerminal(markerApp.status)) return { kind: 'marker', applicationId: markerApp.id }
  return decideMatch(outcome, live)
}

function rowFor(outcome: SyncOutcome, decision: MatchDecision, autoApply: boolean): SyncRow {
  const base = baseRow(outcome)
  if (decision.kind === 'none') return { ...base, result: 'needs_match', candidates: decision.candidates }
  const result = isSignalKind(base.kind) && !autoApply ? 'awaiting_confirm' : 'matched'
  return { ...base, result, matchedBy: decision.kind, applicationId: decision.applicationId }
}

function store(db: Db, outcome: SyncOutcome, autoApply: boolean): { row: SyncRow; outcomeId: number } {
  return transaction(db, () => {
    const existing = findOutcomeByMessageId(db, outcome.messageId)
    if (existing) return { outcomeId: existing.id, row: { ...baseRow(outcome), result: 'known' as const } }
    const marker = markerId(outcome.applicationId)
    const markerApp = marker === null ? undefined : getApplication(db, marker)
    const stored = insertOutcome(db, {
      message_id: outcome.messageId, kind: kindOf(outcome), status: 'pending',
      company: outcome.company ?? null, title: outcome.title ?? null,
      job_url: outcome.jobUrl ?? null, job_ref: outcome.jobRef ?? null,
      received_at: outcome.receivedAt, application_id: markerApp?.id ?? null,
      scheduled_at: outcome.scheduledAt ?? null,
    })
    const decision = decide(db, outcome, listLiveApplicationsForMatching(db))
    if (decision.kind === 'none') setNeedsMatch(db, stored.id, decision.candidates)
    else {
      applyOutcomeMatch(db, stored.id, decision.applicationId, { source: 'sync', matchedBy: decision.kind, autoConfirm: autoApply })
    }
    return { outcomeId: stored.id, row: rowFor(outcome, decision, autoApply) }
  })
}

function plan(db: Db | null, outcomes: SyncOutcome[], autoApply: boolean): SyncRow[] {
  let live = db === null ? [] : listLiveApplicationsForMatching(db)
  return outcomes.map((outcome) => {
    if (db !== null && findOutcomeByMessageId(db, outcome.messageId)) return { ...baseRow(outcome), result: 'known' }
    const decision = decide(db, outcome, live)
    if (decision.kind !== 'none' && kindOf(outcome) === 'rejection') {
      live = live.filter((candidate) => candidate.id !== decision.applicationId)
    }
    return rowFor(outcome, decision, autoApply)
  })
}

export function totalsOf(rows: SyncRow[]): SyncTotals {
  const matched = Object.fromEntries(MATCH_KINDS.map((kind) => [kind, 0])) as Record<MatchKind, number>
  for (const row of rows) if (row.result === 'matched' && row.matchedBy) matched[row.matchedBy]++
  const count = (result: SyncResultKind) => rows.filter((row) => row.result === result).length
  return {
    fetched: rows.length,
    matched: { total: count('matched'), ...matched },
    awaiting_confirm: count('awaiting_confirm'),
    needs_match: count('needs_match'),
    known: count('known'),
    failed: count('failed'),
  }
}

/** An open database the caller keeps (the dashboard), or an opener whose database syncOnce closes when done (the CLI). */
export type SyncTarget = Db | (() => Db | null)

export interface SyncOnceOptions {
  dryRun?: boolean
  fetch?: FetchLike
  /** Called with each problem line as it happens; the same lines end up in `errors`. */
  err?: (line: string) => void
}

export interface SyncRun {
  dryRun: boolean
  scriptVersion: string
  rows: SyncRow[]
  totals: SyncTotals
  acked: number
  errors: string[]
  /** The ack was refused as unauthorized; a refused fetch throws SyncAuthError instead. */
  authRejected: boolean
}

async function storeAndAck(db: Db, client: SyncClient, outcomes: SyncOutcome[], autoApply: boolean, fail: (line: string) => void) {
  const rows: SyncRow[] = []
  const stored: { messageId: string; outcomeId: number }[] = []
  for (const outcome of outcomes) {
    try {
      const result = store(db, outcome, autoApply)
      rows.push(result.row)
      stored.push({ messageId: outcome.messageId, outcomeId: result.outcomeId })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      rows.push({ ...baseRow(outcome), result: 'failed', error: message })
      fail(`could not store outcome ${outcome.messageId}: ${message}`)
    }
  }
  let acked = 0
  let authRejected = false
  if (stored.length > 0) {
    try {
      acked = await client.ack(stored.map((entry) => entry.messageId))
      markSynced(db, stored.map((entry) => entry.outcomeId), nowIso())
    } catch (error) {
      authRejected = error instanceof SyncAuthError
      fail(error instanceof Error ? error.message : String(error))
    }
  }
  return { rows, acked, authRejected }
}

/**
 * One sync: fetch the queued outcomes, store and match each (only plan them with dryRun), then acknowledge the stored
 * ones. Throws when the fetch fails (SyncAuthError for a rejected token); read, store and ack problems come back in
 * `errors`. Shared by `jobduck sync` and the dashboard's auto-sync.
 */
export async function syncOnce(target: SyncTarget, config: SyncConfig, options: SyncOnceOptions = {}): Promise<SyncRun> {
  const dryRun = options.dryRun ?? false
  const errors: string[] = []
  const fail = (line: string) => {
    errors.push(line)
    options.err?.(line)
  }
  const client = createSyncClient({ url: config.url, token: config.token, fetch: options.fetch })
  const { scriptVersion, outcomes, invalid } = await client.pending()
  for (const entry of invalid) fail(`could not read outcome ${entry.messageId || '(no messageId)'}: ${entry.error}`)

  const owned = typeof target === 'function'
  const db = owned ? target() : target
  let rows: SyncRow[]
  let acked = 0
  let authRejected = false
  try {
    if (dryRun) rows = plan(db, outcomes, config.autoApply)
    else if (db === null) throw new Error('sync needs a database to store outcomes in')
    else ({ rows, acked, authRejected } = await storeAndAck(db, client, outcomes, config.autoApply, fail))
  } finally {
    if (owned) db?.close()
  }

  rows.push(...invalid.map(invalidRow))
  return { dryRun, scriptVersion, rows, totals: totalsOf(rows), acked, errors, authRejected }
}
