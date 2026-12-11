import { type Db, one, transaction } from './client'

export const MAIL_THREAD_RESULTS = ['applications', 'rejections', 'untouched'] as const
export type MailThreadResult = (typeof MAIL_THREAD_RESULTS)[number]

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

export interface MailThreadVerdict extends MailThreadRef {
  result: MailThreadResult
  reason?: string | null
  body_read: boolean
}

export type MailThreadCounts = Record<MailThreadResult, number>

const isReason = (value: string): value is MailThreadReason => (MAIL_THREAD_REASONS as readonly string[]).includes(value)

function verdictProblem(row: MailThreadVerdict): string | null {
  const reason = row.reason ?? null
  if (reason !== null && !isReason(reason)) {
    return `reason '${reason}' is not one of ${MAIL_THREAD_REASONS.join(', ')}`
  }
  if (row.result === 'untouched') return reason === null ? 'an untouched thread needs a reason' : null
  if (!row.body_read) return `a thread moved to ${row.result} needs body_read true; leave it untouched with reason body_not_read`
  if (reason !== null) return `a thread moved to ${row.result} takes no reason`
  return null
}

/** The threads never checked, checked when a different message was the newest, or left unread for a retryable reason. */
export function threadsToRead(db: Db, threads: MailThreadRef[]): MailThreadRef[] {
  if (threads.length === 0) return []
  const known = db.prepare(`SELECT thread_id, latest_message_id, result, reason FROM mail_threads
      WHERE thread_id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(threads.map((thread) => thread.thread_id))) as
    (MailThreadRef & { result: MailThreadResult; reason: string | null })[]
  const recorded = new Map(known.map((row) => [row.thread_id, row]))
  return threads.filter((thread) => {
    const row = recorded.get(thread.thread_id)
    if (!row || row.latest_message_id !== thread.latest_message_id) return true
    return row.result === 'untouched' && row.reason !== null && (RETRY_REASONS as readonly string[]).includes(row.reason)
  })
}

/** Upserts each thread's latest verdict with the normalized mail account the run acted from. Nothing is written when any row is invalid. */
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
    const upsert = db.prepare(`INSERT INTO mail_threads
        (thread_id, latest_message_id, result, reason, body_read, sort_id, checked_at, account)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (thread_id) DO UPDATE SET latest_message_id = excluded.latest_message_id,
          result = excluded.result, reason = excluded.reason, body_read = excluded.body_read,
          sort_id = excluded.sort_id, checked_at = excluded.checked_at, account = excluded.account`)
    for (const row of rows) {
      upsert.run(row.thread_id, row.latest_message_id, row.result, row.reason ?? null, row.body_read ? 1 : 0, sortId, checkedAt, account?.trim() || null)
    }
    return rows.length
  })
}

export function countThreadsForSort(db: Db, sortId: number): MailThreadCounts {
  const counts = Object.fromEntries(MAIL_THREAD_RESULTS.map((result) => [result, 0])) as MailThreadCounts
  const rows = db.prepare('SELECT result, COUNT(*) AS n FROM mail_threads WHERE sort_id = ? GROUP BY result')
    .all(sortId) as { result: MailThreadResult; n: number }[]
  for (const row of rows) counts[row.result] = row.n
  return counts
}
