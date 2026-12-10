import { SKILL_FILE, SKILLS } from '../common/assets'
import { FRONT_MATTER } from '../common/skill-front-matter'

export const SORT_MAIL_SKILL = 'jobduck-sort-mail'

/** Step 1 of the sort-mail skill stops with exactly this sentence when the host has no mail tool. */
export const NO_MAIL_TOOL_SENTENCE = "This host has no mail tool, so I can't sort your mail"

export const RESULT_MARKER = 'JOBDUCK_SORT_MAIL'

export const MAIL_SORT_OUTCOMES = ['sorted', 'no_mail_tool', 'signed_out', 'failed'] as const
export type MailSortOutcomeKind = (typeof MAIL_SORT_OUTCOMES)[number]

export const MAIL_SORT_SOURCES = ['dashboard', 'schedule'] as const
export type MailSortSource = (typeof MAIL_SORT_SOURCES)[number]

export const MAIL_SORT_COUNT_KEYS = ['applications', 'rejections', 'untouched'] as const
export type MailSortCounts = Record<(typeof MAIL_SORT_COUNT_KEYS)[number], number>

export type SortMailOutcome =
  | ({ outcome: 'sorted' } & MailSortCounts)
  | { outcome: 'no_mail_tool'; detail: string | null }
  | { outcome: 'failed'; error: string }

export const NO_RESULT_LINE_ERROR = `the sort-mail run ended without a ${RESULT_MARKER} result line`

const COUNT_PLACEHOLDER = '<n>'

export const RESULT_LINE_TEMPLATE = `${RESULT_MARKER} {${MAIL_SORT_COUNT_KEYS.map((key) => `"${key}":${COUNT_PLACEHOLDER}`).join(',')}}`

const WHY_NOW: Record<MailSortSource, string> = {
  dashboard: 'The user asked for this run from the Job Duck dashboard just now.',
  schedule: 'The user turned on sorting job mail in their daily scheduled run, so this run is their own ask.',
}

export function sortMailPrompt(source: MailSortSource): string {
  return [
    `Run the ${SORT_MAIL_SKILL} skill on the user's Inbox now. ${WHY_NOW[source]}`,
    'You run unattended: never wait for input and never ask a question; where the skill would ask, leave that mail untouched.',
    "Use only the host's mail connector tools for mail, never a browser.",
    "Job Duck already checked that the track module is on, so skip the skill's get_permissions check.",
    `End your answer with exactly one last line: ${RESULT_LINE_TEMPLATE}, counting the threads you labelled as applications, labelled as rejections and left untouched.`,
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

function parseCounts(json: string): MailSortCounts | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  if (!MAIL_SORT_COUNT_KEYS.every((key) => isCount(record[key]))) return null
  return Object.fromEntries(MAIL_SORT_COUNT_KEYS.map((key) => [key, record[key]])) as MailSortCounts
}

function lastResultCounts(text: string): MailSortCounts | null {
  const resultLines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith(RESULT_MARKER))
  for (const line of resultLines.reverse()) {
    const counts = parseCounts(line.slice(RESULT_MARKER.length).trim())
    if (counts) return counts
  }
  return null
}

/** Reads a run's final answer. Nothing from the agent's text is copied out: it may hold email content. */
export function readSortMailOutcome(text: string): SortMailOutcome {
  const counts = lastResultCounts(text)
  if (counts) return { outcome: 'sorted', ...counts }
  if (text.includes(NO_MAIL_TOOL_SENTENCE)) return { outcome: 'no_mail_tool', detail: null }
  return { outcome: 'failed', error: NO_RESULT_LINE_ERROR }
}
