import type { Db } from '../engine/db/client'
import { hostDirectory } from '../engine/common/host-directory'
import { HTTP_ACCEPTED, HTTP_BAD_REQUEST, HTTP_CONFLICT, HTTP_OK } from '../engine/common/http-status'
import {
  MAIL_SORT_IN_FLIGHT_MS, MAIL_SORT_LOG_DEFAULT_LIMIT, MAIL_SORT_LOG_MAX_LIMIT, type MailSort, lastSuccessfulMailSort, listMailSorts, mailSortStatus,
} from '../engine/db/mail-sorts'
import { describeMailSort, mailAccountSet, runSortMail, sortMailRefusal } from '../engine/mail/run-sort-mail'
import { readSchedule } from '../engine/schedule/settings'
import { type HostRunner, spawnHost } from '../engine/schedule/system'

export const MAIL_SORT_PATH = '/api/mail/sort'
export const MAIL_SORT_LOG_PATH = '/api/mail/sort/log'
/** How long stop() waits for an aborted sort to record itself before the dashboard closes anyway. */
export const MAIL_SORT_STOP_GRACE_MS = 5_000

export interface MailSortOptions {
  runHost: HostRunner
}

export interface MailSorterContext {
  db: Db
  home: string
  workspace: string
  options?: MailSortOptions
  out: (line: string) => void
  now?: () => Date
}

interface SignIn {
  signInFix: string | null
  signInWarning: string | null
}

export interface MailSorter {
  view(): { status: number; body: unknown }
  /** The recent sorts, newest first; `limit` is the query's, refused unless a whole number from 1 to the maximum. */
  log(limit: string | null): { status: number; body: unknown }
  start(): { status: number; body: unknown }
  /** Aborts the sort started from the dashboard, if any, and waits at most MAIL_SORT_STOP_GRACE_MS for it to end. */
  stop(): Promise<void>
}

/** One log entry: the row's own columns and Job Duck's summary of it, never text the agent wrote. */
export function mailSortLogEntry(sort: MailSort) {
  return {
    id: sort.id,
    started_at: sort.started_at,
    finished_at: sort.finished_at,
    source: sort.source,
    outcome: sort.outcome,
    applications: sort.applications,
    rejections: sort.rejections,
    untouched: sort.untouched,
    interviews: sort.interviews,
    assessments: sort.assessments,
    offers: sort.offers,
    recruiters: sort.recruiters,
    searched_after: sort.searched_after,
    detail: sort.detail,
    error: sort.error,
    summary: describeMailSort(sort),
  }
}

function mailSortLog(db: Db, limit: string | null): { status: number; body: unknown } {
  const wanted = limit === null ? MAIL_SORT_LOG_DEFAULT_LIMIT : Number(limit)
  if (!Number.isInteger(wanted) || wanted < 1 || wanted > MAIL_SORT_LOG_MAX_LIMIT) {
    return { status: HTTP_BAD_REQUEST, body: { error: `limit must be a whole number from 1 to ${MAIL_SORT_LOG_MAX_LIMIT}, got '${limit}'` } }
  }
  return { status: HTTP_OK, body: { sorts: listMailSorts(db, wanted).map(mailSortLogEntry) } }
}

const inFlight = (sort: MailSort | null, now: Date) =>
  sort !== null && sort.finished_at === null && Date.parse(sort.started_at) > now.getTime() - MAIL_SORT_IN_FLIGHT_MS

/**
 * Starts sort-mail runs on the `[schedule] host` agent in the background, one at a time, and reports them from the
 * mail_sorts rows. Nothing the agent wrote is kept or returned: rows and sign-in fixes are Job Duck's own text.
 */
export function createMailSorter(context: MailSorterContext): MailSorter {
  const runHost = context.options?.runHost ?? spawnHost
  const now = context.now ?? (() => new Date())
  let running: Promise<void> | null = null
  let startCalledAt: string | null = null
  let controller: AbortController | null = null
  let signIn: SignIn = { signInFix: null, signInWarning: null }

  const host = () => readSchedule(context.home, context.workspace).host

  const body = () => {
    const status = mailSortStatus(context.db)
    const id = host()
    const directory = hostDirectory()
    const open = inFlight(status.last, now()) ? status.last : null
    return {
      status,
      lastSorted: lastSuccessfulMailSort(context.db) ?? null,
      running: running !== null || open !== null,
      startedAt: open?.started_at ?? (running !== null ? startCalledAt : null),
      host: { id, label: directory.hosts.find((summary) => summary.id === id)?.label ?? id },
      connectGuide: directory.mailSort(id)?.connectGuide ?? null,
      summary: status.last ? describeMailSort(status.last) : null,
      mailAccountSet: mailAccountSet(context.home),
      ...signIn,
    }
  }

  const start = () => {
    if (running !== null || inFlight(mailSortStatus(context.db).last, now())) return { status: HTTP_CONFLICT, body: body() }
    const refusal = sortMailRefusal(context.home)
    if (refusal) return { status: HTTP_BAD_REQUEST, body: { error: refusal } }
    const run = new AbortController()
    controller = run
    startCalledAt = now().toISOString()
    running = runSortMail({
      source: 'dashboard', host: host(), workspace: context.workspace, home: context.home, runHost, now, signal: run.signal,
    })
      .then((result) => {
        if ('inFlight' in result) return
        signIn = { signInFix: result.signInFix, signInWarning: result.signInWarning }
      })
      .catch((error: unknown) => context.out(`mail sort failed: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => {
        running = null
        controller = null
        startCalledAt = null
      })
    return { status: HTTP_ACCEPTED, body: body() }
  }

  return {
    view: () => ({ status: HTTP_OK, body: body() }),
    log: (limit) => mailSortLog(context.db, limit),
    start,
    stop: async () => {
      if (running === null) return
      controller?.abort()
      let timer: ReturnType<typeof setTimeout> | undefined
      const grace = new Promise<void>((resolve) => { timer = setTimeout(resolve, MAIL_SORT_STOP_GRACE_MS) })
      try {
        await Promise.race([running, grace])
      } finally {
        clearTimeout(timer)
      }
    },
  }
}
