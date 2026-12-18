import { SKILL_FILE, SKILLS } from '../common/assets'
import { FRONT_MATTER } from '../common/skill-front-matter'
import { KEPT_MAIL_KINDS, MAIL_THREAD_RESULTS } from '../db/mail-threads'
import { MS_PER_SECOND } from '../common/time'
import { MAX_THREADS_PER_SORT } from './sort-mail-budget'

export const SORT_MAIL_SKILL = 'jobduck-sort-mail'

/** Step 1 of the sort-mail skill stops with exactly this sentence when the host has no mail tool. */
export const NO_MAIL_TOOL_SENTENCE = "This host has no mail tool, so I can't sort your mail"

/** A sort-mail run ends with exactly this sentence when the mail tool is not signed in to the Applications mail account. */
export const WRONG_ACCOUNT_SENTENCE = 'The mail tool is not signed in to the Applications mail account, so I sorted nothing'

export const RESULT_MARKER = 'JOBDUCK_SORT_MAIL'

export const MAIL_SORT_OUTCOMES = ['sorted', 'no_mail_tool', 'signed_out', 'failed', 'wrong_account'] as const
export type MailSortOutcomeKind = (typeof MAIL_SORT_OUTCOMES)[number]

export const MAIL_SORT_SOURCES = ['dashboard', 'schedule'] as const
export type MailSortSource = (typeof MAIL_SORT_SOURCES)[number]

export const MAIL_SORT_COUNT_KEYS = MAIL_THREAD_RESULTS
export type MailSortCounts = Record<(typeof MAIL_SORT_COUNT_KEYS)[number], number>

/** Counts an older sort-mail skill never reported; a result line without them reads them as 0. */
const OPTIONAL_COUNT_KEYS: readonly string[] = KEPT_MAIL_KINDS

/** Whether threads were left unread when the agent stopped at the thread limit. */
export const MORE_MAIL_KEY = 'more'

/** A sorted row's detail when the agent stopped with threads left, shown as is on the dashboard. */
export const MORE_MAIL_LEFT = 'More mail left: sort again to continue'

/** `more` missing means no threads were left. */
export type SortedMail = MailSortCounts & { more?: boolean }

export type SortMailOutcome =
  | ({ outcome: 'sorted' } & SortedMail)
  | { outcome: 'no_mail_tool'; detail: string | null }
  | { outcome: 'wrong_account'; detail: string | null }
  | { outcome: 'failed'; error: string }

export const NO_RESULT_LINE_ERROR = `the sort-mail run ended without a ${RESULT_MARKER} result line`

const COUNT_PLACEHOLDER = '<n>'

export const RESULT_LINE_TEMPLATE = `${RESULT_MARKER} {${[
  ...MAIL_SORT_COUNT_KEYS.map((key) => `"${key}":${COUNT_PLACEHOLDER}`), `"${MORE_MAIL_KEY}":true|false`,
].join(',')}}`

const WHY_NOW: Record<MailSortSource, string> = {
  dashboard: 'The user asked for this run from the Job Duck dashboard just now.',
  schedule: 'The user turned on sorting job mail in their daily scheduled run, so this run is their own ask.',
}

/** Job Duck's own MCP tools a sort-mail run calls, so a host that lists allowed tools must allow them. */
export const SORT_MAIL_JOBDUCK_TOOLS = [
  'check_account', 'check_mail_threads', 'record_mail_threads', 'check_mail_evidence', 'find_application', 'get_application',
  'record_interview',
] as const

/** Gmail's `after:` search term takes epoch seconds. */
export function gmailAfter(searchedAfter: string): number {
  return Math.floor(Date.parse(searchedAfter) / MS_PER_SECOND)
}

function searchInstruction(searchedAfter: string | null): string {
  const paging = 'call check_mail_threads on each page; read only the threads it returns.'
  if (searchedAfter === null) return `Search the whole Inbox page by page, with no date window, and ${paging}`
  return `Search only the Inbox mail after this run's window, ${searchedAfter}: add after:${gmailAfter(searchedAfter)} `
    + `to the skill's Gmail query, search page by page, and ${paging}`
}

/** `searchedAfter` is the sort's stored window: null searches the whole Inbox. */
export function sortMailPrompt(source: MailSortSource, sortId: number, searchedAfter: string | null): string {
  return [
    `Run the ${SORT_MAIL_SKILL} skill on the user's Inbox now. ${WHY_NOW[source]}`,
    'You run unattended: never wait for input and never ask a question; where the skill would ask, leave that mail untouched.',
    "Use only the host's mail connector tools for mail, never a browser.",
    "Job Duck already checked that the track module is on, so skip the skill's get_settings check.",
    "Follow the skill's step 2 before anything else: read the From address of the newest message in the Sent folder, and call check_account with page applications, channel mail and that address as observed.",
    `On any answer but match, search, read and move nothing, and end with exactly this sentence: ${WRONG_ACCOUNT_SENTENCE}`,
    'Pass that address as account to every record_mail_threads call that records a labelled thread.',
    `This run's sort_id is ${sortId}: pass it to every record_mail_threads call.`,
    searchInstruction(searchedAfter),
    'Read every thread body with the get_thread tool in PLAIN_TEXT before classifying it; the subject and snippet never decide a label, and a thread whose body you could not read stays untouched with reason body_not_read.',
    'Record every thread you read with record_mail_threads, labelled or untouched.',
    `The thread limit for this run is ${MAX_THREADS_PER_SORT}: once you have read ${MAX_THREADS_PER_SORT} threads, read no new ones and end as below; the next sort continues with the rest.`,
    `End your answer with exactly one last line: ${RESULT_LINE_TEMPLATE}, counting only the threads you read this run by the result you recorded for each (${MAIL_SORT_COUNT_KEYS.join(', ')}); "${MORE_MAIL_KEY}" is true when threads check_mail_threads returned were left unread at the limit, else false.`,
    `When step 1 of the skill stops, end with its sentence instead: ${NO_MAIL_TOOL_SENTENCE}`,
  ].join('\n')
}

export const SORT_MAIL_REFERENCES = ['references/mail-hosts.md'] as const

/** The sort-mail skill's text without its front matter, then its references, so a run needs no file tools to read the skill. */
export function sortMailSystemNote(): string {
  const files = SKILLS[SORT_MAIL_SKILL]
  const skill = files?.[SKILL_FILE]
  if (skill === undefined) throw new Error(`no shipped skill named ${SORT_MAIL_SKILL}`)
  const references = SORT_MAIL_REFERENCES.map((path) => {
    const text = files?.[path]
    if (text === undefined) throw new Error(`the ${SORT_MAIL_SKILL} skill ships no ${path}`)
    return `The skill's ${path}:\n\n${text.trim()}`
  })
  return [skill.replace(FRONT_MATTER, '').trim(), ...references].join('\n\n')
}

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0

function parseSorted(json: string): SortedMail | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  const countOf = (key: string) => (record[key] === undefined && OPTIONAL_COUNT_KEYS.includes(key) ? 0 : record[key])
  if (!MAIL_SORT_COUNT_KEYS.every((key) => isCount(countOf(key)))) return null
  const counts = Object.fromEntries(MAIL_SORT_COUNT_KEYS.map((key) => [key, countOf(key)])) as MailSortCounts
  return { ...counts, more: record[MORE_MAIL_KEY] === true }
}

function lastResult(text: string): SortedMail | null {
  const resultLines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith(RESULT_MARKER))
  for (const line of resultLines.reverse()) {
    const sorted = parseSorted(line.slice(RESULT_MARKER.length).trim())
    if (sorted) return sorted
  }
  return null
}

/** Reads a run's final answer. Nothing from the agent's text is copied out: it may hold email content. */
export function readSortMailOutcome(text: string): SortMailOutcome {
  const sorted = lastResult(text)
  if (sorted) return { outcome: 'sorted', ...sorted }
  if (text.includes(WRONG_ACCOUNT_SENTENCE)) return { outcome: 'wrong_account', detail: null }
  if (text.includes(NO_MAIL_TOOL_SENTENCE)) return { outcome: 'no_mail_tool', detail: null }
  return { outcome: 'failed', error: NO_RESULT_LINE_ERROR }
}
