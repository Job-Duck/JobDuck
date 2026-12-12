import { type Db, one, transaction } from './client'

/**
 * Each label sort-mail gives a job thread, and whether the thread stays in the Inbox, unread, because it waits on the
 * user. Migration 032's CHECK holds the same results; tests/mail-threads.test.ts compares them.
 */
export const MAIL_THREAD_KINDS = {
  applications: { label: 'Job Duck/Applications', kept: false },
  rejections: { label: 'Job Duck/Rejections', kept: false },
  interviews: { label: 'Job Duck/Interviews', kept: true },
  assessments: { label: 'Job Duck/Assessments', kept: true },
  offers: { label: 'Job Duck/Offers', kept: true },
  recruiters: { label: 'Job Duck/Recruiters', kept: true },
} as const
export type MailThreadKind = keyof typeof MAIL_THREAD_KINDS

export type MailThreadResult = MailThreadKind | 'untouched'

const MAIL_THREAD_KIND_NAMES = Object.keys(MAIL_THREAD_KINDS) as MailThreadKind[]
const ALL_RESULTS: MailThreadResult[] = [...MAIL_THREAD_KIND_NAMES, 'untouched']

export const MAIL_THREAD_RESULTS = ALL_RESULTS as [MailThreadResult, ...MailThreadResult[]]

export type KeptMailKind = { [K in MailThreadKind]: (typeof MAIL_THREAD_KINDS)[K]['kept'] extends true ? K : never }[MailThreadKind]

/** The results whose thread waits on the user, so it is labelled but stays in the Inbox until the user handles it. */
export const KEPT_MAIL_KINDS = MAIL_THREAD_KIND_NAMES.filter((kind) => MAIL_THREAD_KINDS[kind].kept) as KeptMailKind[]

export const isKeptKind = (result: string): result is KeptMailKind => (KEPT_MAIL_KINDS as readonly string[]).includes(result)

/** Why a thread stayed in the Inbox. Migration 025's CHECK holds the same set; tests/mail-threads.test.ts compares them. */
export const MAIL_THREAD_REASONS = [
  'not_job_mail', 'not_certain', 'quote_not_found', 'body_not_read', 'user_last', 'protected_label', 'invalid_answer',
] as const
export type MailThreadReason = (typeof MAIL_THREAD_REASONS)[number]

/** Reasons that mean the thread was never judged, so it is read again even when its newest message is unchanged. */
export const RETRY_REASONS: readonly MailThreadReason[] = ['body_not_read']

export interface MailThreadRef {
  thread_id: string
  latest_message_id: string
}

export interface MailThreadToRead extends MailThreadRef {
  /** The thread's stored result, so a kept label it no longer fits can be removed; null when never checked. */
  previous_result: MailThreadResult | null
}

export interface MailThreadVerdict extends MailThreadRef {
  result: MailThreadResult
  reason?: string | null
  body_read: boolean
  /** Kept results only: the tracked application the thread was matched to. */
  application_id?: number | null
  /** Kept results only: the interview round recorded from the thread, on application_id. */
  event_id?: number | null
  /** Kept results only: the company the thread is from, as the agent named it. */
  company?: string | null
}

export interface NeedsYouThread {
  thread_id: string
  kind: KeptMailKind
  label: string
  account: string | null
  checked_at: string
  company: string | null
  application: { id: number; company: string; title: string } | null
  round: { id: number; stage_type: string; scheduled_at: string | null } | null
}

export type MailThreadCounts = Record<MailThreadResult, number>

const isReason = (value: string): value is MailThreadReason => (MAIL_THREAD_REASONS as readonly string[]).includes(value)

function verdictProblem(row: MailThreadVerdict): string | null {
  const reason = row.reason ?? null
  if (reason !== null && !isReason(reason)) {
    return `reason '${reason}' is not one of ${MAIL_THREAD_REASONS.join(', ')}`
  }
  const linked = (row.application_id ?? null) !== null || (row.event_id ?? null) !== null || (row.company ?? null) !== null
  if (linked && !isKeptKind(row.result)) {
    return `application_id, event_id and company are only for ${KEPT_MAIL_KINDS.join(', ')}, not ${row.result}`
  }
  if ((row.event_id ?? null) !== null && (row.application_id ?? null) === null) return 'event_id needs the application_id it belongs to'
  if (row.result === 'untouched') return reason === null ? 'an untouched thread needs a reason' : null
  if (!row.body_read) return `a thread moved to ${row.result} needs body_read true; leave it untouched with reason body_not_read`
  if (reason !== null) return `a thread moved to ${row.result} takes no reason`
  return null
}

const isRetryReason = (reason: string | null | undefined) => (RETRY_REASONS as readonly string[]).includes(reason ?? '')

/**
 * The threads never checked, checked when a different message was the newest, or left unread for a retryable reason,
 * each with its stored result.
 */
export function threadsToRead(db: Db, threads: MailThreadRef[]): MailThreadToRead[] {
  if (threads.length === 0) return []
  const known = db.prepare(`SELECT thread_id, latest_message_id, result, reason FROM mail_threads
      WHERE thread_id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(threads.map((thread) => thread.thread_id))) as
    (MailThreadRef & { result: MailThreadResult; reason: string | null })[]
  const recorded = new Map(known.map((row) => [row.thread_id, row]))
  return threads.filter((thread) => {
    const row = recorded.get(thread.thread_id)
    if (!row || row.latest_message_id !== thread.latest_message_id) return true
    return row.result === 'untouched' && isRetryReason(row.reason)
  }).map((thread) => ({ ...thread, previous_result: recorded.get(thread.thread_id)?.result ?? null }))
}

/**
 * How an untouched verdict lands on a thread stored as kept: the thread still waits on the user unless they replied, so
 * the kept row stays and only its newest message, check time and account advance; a retryable reason leaves the row as
 * it is, to be read again. Either way the row is marked untouched in this sort (untouched_sort_id), so the sort's counts
 * match what the agent reported.
 */
function untouchedOnKept(db: Db, row: MailThreadVerdict): 'replace' | 'advance' | 'keep' {
  if (row.result !== 'untouched' || row.reason === 'user_last') return 'replace'
  const storedRow = one<{ result: string }>(db.prepare('SELECT result FROM mail_threads WHERE thread_id = ?'), row.thread_id)
  if (!storedRow || !isKeptKind(storedRow.result)) return 'replace'
  return isRetryReason(row.reason) ? 'keep' : 'advance'
}

function linkProblem(db: Db, row: MailThreadVerdict): string | null {
  const applicationId = row.application_id ?? null
  const eventId = row.event_id ?? null
  if (applicationId !== null && !one(db.prepare('SELECT 1 FROM applications WHERE id = ? AND deleted_at IS NULL'), applicationId)) {
    return `application ${applicationId} not found`
  }
  if (eventId === null) return null
  const event = one<{ application_id: number }>(db.prepare('SELECT application_id FROM application_events WHERE id = ?'), eventId)
  if (!event) return `event ${eventId} not found`
  return event.application_id === applicationId ? null : `event ${eventId} does not belong to application ${applicationId}`
}

/**
 * Upserts each thread's latest verdict with the normalized mail account the run acted from. A kept thread keeps its
 * handled_at only while its newest message is unchanged; a non-kept result clears application_id, event_id, company and
 * handled_at, which no CHECK enforces so that an older build's upsert still succeeds. An untouched verdict on a kept
 * thread replaces it only for user_last (see untouchedOnKept). Nothing is written when any row is invalid.
 */
export function recordMailThreads(
  db: Db, sortId: number | null, rows: MailThreadVerdict[], now = new Date(), account: string | null = null,
): number {
  rows.forEach((row, index) => {
    const problem = verdictProblem(row)
    if (problem) throw new Error(`thread ${index} (${row.thread_id}): ${problem}`)
  })
  const checkedAt = now.toISOString()
  return transaction(db, () => {
    if (sortId !== null && !one(db.prepare('SELECT 1 FROM mail_sorts WHERE id = ?'), sortId)) {
      throw new Error(`mail sort ${sortId} not found`)
    }
    rows.forEach((row, index) => {
      const problem = linkProblem(db, row)
      if (problem) throw new Error(`thread ${index} (${row.thread_id}): ${problem}`)
    })
    const upsert = db.prepare(`INSERT INTO mail_threads
        (thread_id, latest_message_id, result, reason, body_read, sort_id, checked_at, account, application_id, event_id, company)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (thread_id) DO UPDATE SET
          handled_at = CASE WHEN ? = 1 AND mail_threads.latest_message_id = excluded.latest_message_id
            THEN mail_threads.handled_at END,
          latest_message_id = excluded.latest_message_id,
          result = excluded.result, reason = excluded.reason, body_read = excluded.body_read,
          sort_id = excluded.sort_id, checked_at = excluded.checked_at, account = excluded.account,
          application_id = excluded.application_id, event_id = excluded.event_id, company = excluded.company,
          untouched_sort_id = NULL`)
    const advance = db.prepare(`UPDATE mail_threads SET latest_message_id = ?, checked_at = ?, account = COALESCE(?, account), untouched_sort_id = ?
        WHERE thread_id = ?`)
    const keep = db.prepare('UPDATE mail_threads SET untouched_sort_id = ? WHERE thread_id = ?')
    for (const row of rows) {
      const onKept = untouchedOnKept(db, row)
      if (onKept === 'keep') {
        keep.run(sortId, row.thread_id)
        continue
      }
      if (onKept === 'advance') {
        advance.run(row.latest_message_id, checkedAt, account?.trim() || null, sortId, row.thread_id)
        continue
      }
      const kept = isKeptKind(row.result)
      upsert.run(row.thread_id, row.latest_message_id, row.result, row.reason ?? null, row.body_read ? 1 : 0, sortId, checkedAt,
        account?.trim() || null, kept ? row.application_id ?? null : null, kept ? row.event_id ?? null : null,
        kept ? row.company?.trim() || null : null, kept ? 1 : 0)
    }
    return rows.length
  })
}

/**
 * Each thread counted once by the verdict this sort recorded last: a kept row this sort left untouched (untouched_sort_id)
 * counts as untouched, though it keeps its kept result.
 */
export function countThreadsForSort(db: Db, sortId: number): MailThreadCounts {
  const counts = Object.fromEntries(MAIL_THREAD_RESULTS.map((result) => [result, 0])) as MailThreadCounts
  const rows = db.prepare(`SELECT CASE WHEN untouched_sort_id IS ? THEN 'untouched' ELSE result END AS verdict, COUNT(*) AS n
      FROM mail_threads WHERE sort_id = ? OR untouched_sort_id = ? GROUP BY verdict`)
    .all(sortId, sortId, sortId) as { verdict: MailThreadResult; n: number }[]
  for (const row of rows) counts[row.verdict] = row.n
  return counts
}

const keptPlaceholders = KEPT_MAIL_KINDS.map(() => '?').join(', ')

interface NeedsYouRow {
  thread_id: string
  kind: KeptMailKind
  account: string | null
  checked_at: string
  company: string | null
  application_id: number | null
  application_company: string | null
  application_title: string | null
  event_id: number | null
  stage_type: string | null
  scheduled_at: string | null
}

/** Kept threads the user has not marked handled, newest first, with the application and round each was matched to. */
export function listNeedsYou(db: Db): NeedsYouThread[] {
  const rows = db.prepare(`SELECT t.thread_id, t.result AS kind, t.account, t.checked_at, t.company,
      a.id AS application_id, COALESCE(a.company_override, p.company) AS application_company,
      COALESCE(a.title_override, p.title) AS application_title,
      e.id AS event_id, e.stage_type, e.scheduled_at
    FROM mail_threads t
    LEFT JOIN applications a ON a.id = t.application_id AND a.deleted_at IS NULL
    LEFT JOIN postings p ON p.id = a.posting_id
    LEFT JOIN application_events e ON e.id = t.event_id
    WHERE t.result IN (${keptPlaceholders}) AND t.handled_at IS NULL
    ORDER BY t.checked_at DESC, t.thread_id`).all(...KEPT_MAIL_KINDS) as NeedsYouRow[]
  return rows.map((row) => {
    const application = row.application_id === null
      ? null
      : { id: row.application_id, company: row.application_company ?? '', title: row.application_title ?? '' }
    return {
      thread_id: row.thread_id,
      kind: row.kind,
      label: MAIL_THREAD_KINDS[row.kind].label,
      account: row.account,
      checked_at: row.checked_at,
      company: application?.company || row.company,
      application,
      round: row.event_id === null || row.stage_type === null
        ? null
        : { id: row.event_id, stage_type: row.stage_type, scheduled_at: row.scheduled_at },
    }
  })
}

/** Marks a kept thread handled, so it leaves Needs You until a newer message arrives. False when no kept thread has that id. */
export function markNeedsYouHandled(db: Db, threadId: string, now = new Date()): boolean {
  const row = one(db.prepare(`UPDATE mail_threads SET handled_at = COALESCE(handled_at, ?)
      WHERE thread_id = ? AND result IN (${keptPlaceholders}) RETURNING thread_id`), now.toISOString(), threadId, ...KEPT_MAIL_KINDS)
  return row !== undefined
}
