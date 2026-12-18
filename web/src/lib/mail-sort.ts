import { ApiError, fetchJSON, isConflict, postJSON } from './api'
import { stamp } from './format'

export const MAIL_SORT_PATH = '/api/mail/sort'
export const MAIL_SORT_LOG_PATH = '/api/mail/sort/log'
export const MAIL_SORT_POLL_MS = 3000

export type MailSortOutcome = 'sorted' | 'no_mail_tool' | 'signed_out' | 'failed' | 'wrong_account'

export interface MailSortRow {
  id: number
  started_at: string
  finished_at: string | null
  source: 'dashboard' | 'schedule'
  host: string
  outcome: MailSortOutcome | null
  applications: number | null
  rejections: number | null
  untouched: number | null
  /** Kept threads: labelled and left in the Inbox because they wait on the user. Absent from an older server. */
  interviews?: number | null
  assessments?: number | null
  offers?: number | null
  recruiters?: number | null
  detail: string | null
  error: string | null
}

export interface MailSortView {
  status: { last: MailSortRow | null; connected: boolean | null }
  lastSorted: MailSortRow | null
  running: boolean
  startedAt: string | null
  host: { id: string; label: string }
  connectGuide: { url: string; steps: string } | null
  summary: string | null
  signInFix: string | null
  signInWarning: string | null
  /** False while `[track] mail_account` is blank: the server refuses a sort until it is set. */
  mailAccountSet: boolean
}

export const fetchMailSort = () => fetchJSON<MailSortView>(MAIL_SORT_PATH)

/** Starts a sort; a 409 means one is already running, and its body is the same view. */
export async function startMailSort(): Promise<MailSortView> {
  try {
    return await postJSON<MailSortView>(MAIL_SORT_PATH)
  } catch (error) {
    if (isConflict(error)) return (error as ApiError).data as MailSortView
    throw error
  }
}

export const SORT_MAIL_LABEL = 'Sort Mail'
export const SORTING_MAIL_LABEL = 'Sorting…'
export const MAIL_NOT_CONNECTED_LABEL = 'Mail Not Connected'
export const MAIL_SORT_TICK_MS = 1000
export const SORTING_MAIL_TOOLTIP =
  'Your agent is sorting your job mail in the background. It usually takes a few minutes. You can keep using the dashboard, and your inbox updates as threads move.'

export const MAIL_ACCOUNT_NOT_SET_TOOLTIP = 'Set your mail account in Applications Settings to sort mail'
export const WRONG_ACCOUNT_MESSAGE = "The last mail sort moved nothing: your agent's mail connector is not signed in to the Applications mail account. "
  + 'Set the account in Applications Settings, or sign the connector in to that account.'

const SECONDS_PER_MINUTE = 60
const MINUTES_PER_HOUR = 60
const MS_PER_SECOND = 1000

const twoDigits = (value: number) => String(value).padStart(2, '0')

/** Elapsed time as m:ss, or h:mm:ss from an hour on, counting from 0:00 and never below it. */
export function elapsedClock(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / MS_PER_SECOND))
  const seconds = totalSeconds % SECONDS_PER_MINUTE
  const totalMinutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE)
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR)
  if (hours === 0) return `${totalMinutes}:${twoDigits(seconds)}`
  return `${hours}:${twoDigits(totalMinutes % MINUTES_PER_HOUR)}:${twoDigits(seconds)}`
}

export const sortingElapsed = (startedAt: string | null, now: number) =>
  elapsedClock(startedAt === null ? 0 : now - Date.parse(startedAt))

export function sortMailButtonLabel(view: MailSortView | null, starting: boolean, now: number = Date.now()): string {
  if (starting || view?.running) return `${SORTING_MAIL_LABEL} ${sortingElapsed(view?.startedAt ?? null, now)}`
  if (view?.status.connected === false) return MAIL_NOT_CONNECTED_LABEL
  return SORT_MAIL_LABEL
}

export const sortMailBusy = (view: MailSortView | null, starting: boolean) => starting || view?.running === true

/** True once the view says no mail account is set and no sort is running, so the button cannot start one. */
export const sortMailBlocked = (view: MailSortView | null, starting: boolean) =>
  view !== null && !view.mailAccountSet && !sortMailBusy(view, starting)

const KEPT_COUNT_KEYS = ['interviews', 'assessments', 'offers', 'recruiters'] as const

/** The threads a sorted run labelled and kept in the Inbox because they wait on the user. */
export const keptCount = (sort: Pick<MailSortRow, (typeof KEPT_COUNT_KEYS)[number]>) => KEPT_COUNT_KEYS.reduce((sum, key) => sum + (sort[key] ?? 0), 0)

/** The counts of a sorted run, then its detail, which says when more mail was left for the next sort. */
export function sortedCountsLine(sort: MailSortRow): string {
  const kept = keptCount(sort)
  const keptPart = kept > 0 ? `kept ${kept} in the Inbox for you, ` : ''
  const counts = `Moved ${sort.applications ?? 0} to Applications, ${sort.rejections ?? 0} to Rejections, ${keptPart}left ${sort.untouched ?? 0} untouched`
  return sort.detail ? `${counts}. ${sort.detail}` : counts
}

/** The line shown under the buttons while a sort runs, with its start in the browser's local short time. */
export function sortingStatusLine(startedAt: string, locale?: string, timeZone?: string): string {
  const time = new Date(startedAt).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit', timeZone })
  return `Sorting Your Job Mail · Started ${time}`
}

export const sortedWhen = (sort: MailSortRow) => `Last sorted ${stamp(sort.finished_at ?? sort.started_at)}`

export type MailSortNotice =
  | { kind: 'no_mail_tool'; message: string; detail: string | null; guide: MailSortView['connectGuide'] }
  | { kind: 'signed_out'; message: string }
  | { kind: 'failed'; message: string }
  | { kind: 'wrong_account'; message: string }

/** What the page says about the last finished sort when it did not sort; null after a sorted run or while one runs. */
export function mailSortNotice(view: MailSortView): MailSortNotice | null {
  const last = view.status.last
  if (view.running || !last || last.finished_at === null) return null
  const agent = view.host.label
  if (last.outcome === 'no_mail_tool') {
    return {
      kind: 'no_mail_tool',
      message: `${agent} has no mail connector, so Job Duck can't sort your mail.`,
      detail: last.detail,
      guide: view.connectGuide,
    }
  }
  if (last.outcome === 'signed_out') {
    return { kind: 'signed_out', message: [`${agent} is signed out, so Job Duck can't sort your mail.`, view.signInFix].filter(Boolean).join(' ') }
  }
  if (last.outcome === 'wrong_account') return { kind: 'wrong_account', message: WRONG_ACCOUNT_MESSAGE }
  if (last.outcome === 'failed') return { kind: 'failed', message: `Last mail sort: ${view.summary ?? 'failed'}` }
  return null
}

export const signInWarningLine = (view: MailSortView) =>
  view.signInWarning ? `${view.host.label}'s sign-in ends soon. ${view.signInWarning}` : null

/** One sort in the log: the row's columns, its searched window and the server's own summary of it. */
export interface MailSortLogEntry extends Omit<MailSortRow, 'host'> {
  /** ISO time the sort searched mail after; null searched the whole Inbox. */
  searched_after: string | null
  summary: string
}

export const fetchMailSortLog = () => fetchJSON<{ sorts: MailSortLogEntry[] }>(MAIL_SORT_LOG_PATH).then((body) => body.sorts)

export const MAIL_SORT_LOG_TITLE = 'Sort Mail Log'
export const MAIL_SORT_LOG_DESCRIPTION = 'Each mail sort, newest first: from the dashboard or the daily run, what it searched and what it did.'
export const MAIL_SORT_LOG_EMPTY = 'No Mail Sorts Yet'
export const MAIL_SORT_LOG_EMPTY_HINT = 'Sort Mail, or the daily run, adds a row here each time it runs.'
export const WHOLE_INBOX_LABEL = 'Whole Inbox'
export const MAIL_SORT_LOG_COLUMNS = ['Started', 'Source', 'Result', 'Window', 'Applications', 'Rejections', 'Kept', 'Untouched', 'Detail'] as const

const SOURCE_LABELS: Record<MailSortRow['source'], string> = { dashboard: 'Dashboard', schedule: 'Schedule' }
const RESULT_LABELS: Record<MailSortOutcome, string> = {
  sorted: 'Sorted',
  no_mail_tool: 'No Mail Connector',
  signed_out: 'Signed Out',
  failed: 'Failed',
  wrong_account: 'Wrong Account',
}

const localDateTime = (iso: string, locale?: string, timeZone?: string) =>
  new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone })

export const sortStartedLabel = (entry: MailSortLogEntry, locale?: string, timeZone?: string) => localDateTime(entry.started_at, locale, timeZone)

export const sortSourceLabel = (entry: MailSortLogEntry) => SOURCE_LABELS[entry.source] ?? entry.source

export function sortResultLabel(entry: MailSortLogEntry): string {
  if (entry.finished_at === null) return 'Running'
  return entry.outcome === null ? 'Unknown' : RESULT_LABELS[entry.outcome] ?? entry.outcome
}

export const sortWindowLabel = (entry: MailSortLogEntry, locale?: string, timeZone?: string) =>
  (entry.searched_after === null ? WHOLE_INBOX_LABEL : `After ${localDateTime(entry.searched_after, locale, timeZone)}`)

export interface MailSortLogCounts {
  applications: number
  rejections: number
  kept: number
  untouched: number
}

/** The counts the counts line shows, for a sorted run only; any other run moved nothing it could count. */
export function sortLogCounts(entry: MailSortLogEntry): MailSortLogCounts | null {
  if (entry.finished_at === null || entry.outcome !== 'sorted') return null
  return { applications: entry.applications ?? 0, rejections: entry.rejections ?? 0, kept: keptCount(entry), untouched: entry.untouched ?? 0 }
}

/** A sorted run's detail (mail left for the next sort), or why any other finished run did not sort. */
export function sortLogDetail(entry: MailSortLogEntry): string | null {
  if (entry.finished_at === null) return null
  if (entry.outcome === 'sorted') return entry.detail
  return entry.detail ?? entry.error
}

/** Changes when a sort starts or finishes, so an open log reloads then. */
export const mailSortLogKey = (view: MailSortView | null) =>
  `${view?.status.last?.id ?? ''}:${view?.status.last?.finished_at ?? ''}:${view?.running === true}`
