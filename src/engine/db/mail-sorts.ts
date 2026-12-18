import { MS_PER_HOUR, MS_PER_MINUTE } from '../common/time'
import { MAIL_PRECHECK_TIMEOUT_MS, SORT_MAIL_TIMEOUT_MS } from '../mail/sort-mail-budget'
import { MAIL_SORT_COUNT_KEYS, MORE_MAIL_LEFT, type MailSortOutcomeKind, type MailSortSource, type SortMailOutcome } from '../mail/sort-mail'
import { type Db, one, transaction } from './client'

const IN_FLIGHT_MARGIN_MINUTES = 2
const IN_FLIGHT_MINUTES = Math.ceil((MAIL_PRECHECK_TIMEOUT_MS + SORT_MAIL_TIMEOUT_MS) / MS_PER_MINUTE) + IN_FLIGHT_MARGIN_MINUTES

/** A sort with no finished_at younger than this is still in flight; an older one was abandoned. */
export const MAIL_SORT_IN_FLIGHT_MS = IN_FLIGHT_MINUTES * MS_PER_MINUTE

/** How far before the last complete sort's start the next one searches, for clock skew and late delivery. */
export const MAIL_SORT_WINDOW_OVERLAP_MS = MS_PER_HOUR

/** How many sorts the log lists when the caller names no limit, and the most it ever lists. */
export const MAIL_SORT_LOG_DEFAULT_LIMIT = 50
export const MAIL_SORT_LOG_MAX_LIMIT = 200

export const MAIL_SORT_ABANDONED_ERROR = `did not finish within ${IN_FLIGHT_MINUTES} minutes; marked abandoned`

export interface MailSort {
  id: number
  started_at: string
  finished_at: string | null
  source: MailSortSource
  host: string
  outcome: MailSortOutcomeKind | null
  applications: number | null
  rejections: number | null
  untouched: number | null
  interviews: number | null
  assessments: number | null
  offers: number | null
  recruiters: number | null
  detail: string | null
  error: string | null
  /** ISO time the sort searched mail after; null searched the whole Inbox. */
  searched_after: string | null
  /** 1 when the run recorded its window (every run since migration 034); only those runs move the window. */
  window_recorded: number
}

/** What a finished sort records: the outcome read from the agent's answer, or the runner's own signed_out. */
export type MailSortResult = SortMailOutcome | { outcome: 'signed_out'; detail: string | null }

export interface FinishMailSortInput {
  finishedAt: string
  outcome: MailSortResult
}

export type StartMailSortResult = { started: MailSort } | { inFlight: MailSort }

export interface MailSortStatus {
  last: MailSort | null
  /** False after a no_mail_tool run until a sorted one is newer, true after a sorted run, null before either. */
  connected: boolean | null
}

const LATEST = 'ORDER BY started_at DESC, id DESC LIMIT 1'

/**
 * Where the next sort's search starts: the latest sorted run that recorded its window, minus the overlap when it was
 * complete, its own window when it stopped at the thread limit, so the next sort finishes the same mail, and null (the
 * whole Inbox) with no such run. Runs with any other outcome, and sorted runs from before migration 034, never move it.
 */
export function mailSortWindow(db: Db): string | null {
  const last = one<MailSort>(db.prepare(`SELECT * FROM mail_sorts WHERE outcome = 'sorted' AND window_recorded = 1 ${LATEST}`))
  if (!last) return null
  if (last.detail === MORE_MAIL_LEFT) return last.searched_after
  return new Date(Date.parse(last.started_at) - MAIL_SORT_WINDOW_OVERLAP_MS).toISOString()
}

/**
 * Starts a sort unless another one is in flight (unfinished and started less than MAIL_SORT_IN_FLIGHT_MS ago). Older
 * unfinished sorts are closed as failed and abandoned first, so a crashed run never blocks the next one.
 */
export function startMailSort(db: Db, input: { source: MailSortSource; host: string; now: Date }): StartMailSortResult {
  const startedAt = input.now.toISOString()
  const cutoff = new Date(input.now.getTime() - MAIL_SORT_IN_FLIGHT_MS).toISOString()
  return transaction(db, () => {
    const running = one<MailSort>(db.prepare(`SELECT * FROM mail_sorts
        WHERE finished_at IS NULL AND started_at > ? ${LATEST}`), cutoff)
    if (running) return { inFlight: running }
    db.prepare(`UPDATE mail_sorts SET finished_at = ?, outcome = 'failed', error = COALESCE(error, ?)
        WHERE finished_at IS NULL AND started_at <= ?`).run(startedAt, MAIL_SORT_ABANDONED_ERROR, cutoff)
    const started = one<MailSort>(db.prepare(`INSERT INTO mail_sorts (started_at, source, host, searched_after, window_recorded)
        VALUES (?, ?, ?, ?, 1) RETURNING *`), startedAt, input.source, input.host, mailSortWindow(db))
    if (!started) throw new Error('startMailSort returned no row')
    return { started }
  })
}

export function finishMailSort(db: Db, id: number, input: FinishMailSortInput): MailSort {
  const result = input.outcome
  const counts = result.outcome === 'sorted' ? result : null
  const detail = 'detail' in result ? result.detail : counts?.more === true ? MORE_MAIL_LEFT : null
  const countColumns = MAIL_SORT_COUNT_KEYS.map((key) => `${key} = ?`).join(', ')
  const row = one<MailSort>(db.prepare(`UPDATE mail_sorts
      SET finished_at = ?, outcome = ?, ${countColumns}, detail = ?, error = ?
      WHERE id = ? RETURNING *`),
    input.finishedAt, result.outcome, ...MAIL_SORT_COUNT_KEYS.map((key) => counts?.[key] ?? null),
    detail, 'error' in result ? result.error : null, id)
  if (!row) throw new Error(`mail sort ${id} not found`)
  return row
}

export function lastMailSort(db: Db): MailSort | undefined {
  return one<MailSort>(db.prepare(`SELECT * FROM mail_sorts ${LATEST}`))
}

/** The latest sorts, newest first, at most `limit` clamped to 1..MAIL_SORT_LOG_MAX_LIMIT. */
export function listMailSorts(db: Db, limit: number = MAIL_SORT_LOG_DEFAULT_LIMIT): MailSort[] {
  const wanted = Number.isFinite(limit) ? Math.floor(limit) : MAIL_SORT_LOG_DEFAULT_LIMIT
  const capped = Math.min(Math.max(wanted, 1), MAIL_SORT_LOG_MAX_LIMIT)
  return db.prepare(`SELECT * FROM mail_sorts ORDER BY started_at DESC, id DESC LIMIT ?`).all(capped) as MailSort[]
}

export function lastSuccessfulMailSort(db: Db): MailSort | undefined {
  return one<MailSort>(db.prepare(`SELECT * FROM mail_sorts WHERE outcome = 'sorted' ${LATEST}`))
}

export function mailSortStatus(db: Db): MailSortStatus {
  const decisive = one<MailSort>(db.prepare(`SELECT * FROM mail_sorts
      WHERE outcome IN ('sorted', 'no_mail_tool') ${LATEST}`))
  return {
    last: lastMailSort(db) ?? null,
    connected: decisive ? decisive.outcome === 'sorted' : null,
  }
}
