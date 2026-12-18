import { describe, expect, test } from 'bun:test'
import {
  MAIL_SORT_LOG_COLUMNS, MAIL_SORT_LOG_EMPTY, MAIL_SORT_LOG_TITLE, type MailSortLogEntry, type MailSortRow, SORTING_MAIL_TOOLTIP, WHOLE_INBOX_LABEL, elapsedClock,
  mailSortLogKey, sortLogCounts, sortLogDetail, sortResultLabel, sortSourceLabel, sortStartedLabel, sortWindowLabel, sortedCountsLine, sortingElapsed,
  sortingStatusLine,
} from '../web/src/lib/mail-sort'

describe('the elapsed sort clock', () => {
  test('formats seconds as m:ss', () => {
    expect(elapsedClock(0)).toBe('0:00')
    expect(elapsedClock(45_000)).toBe('0:45')
    expect(elapsedClock(108_000)).toBe('1:48')
    expect(elapsedClock(725_000)).toBe('12:05')
  })

  test('reads past 10 minutes as mm:ss and from an hour on as h:mm:ss', () => {
    expect(elapsedClock((27 * 60 + 5) * 1000)).toBe('27:05')
    expect(elapsedClock((59 * 60 + 59) * 1000)).toBe('59:59')
    expect(elapsedClock(60 * 60 * 1000)).toBe('1:00:00')
    expect(elapsedClock((3600 + 2 * 60 + 3) * 1000)).toBe('1:02:03')
    expect(elapsedClock((10 * 3600 + 15 * 60) * 1000)).toBe('10:15:00')
  })

  test('drops partial seconds and never runs below zero', () => {
    expect(elapsedClock(59_999)).toBe('0:59')
    expect(elapsedClock(-3_000)).toBe('0:00')
  })

  test('counts from the server start time, or 0:00 without one', () => {
    const startedAt = '2026-12-01T14:47:00.000Z'
    expect(sortingElapsed(startedAt, Date.parse(startedAt) + 45_000)).toBe('0:45')
    expect(sortingElapsed(null, Date.now())).toBe('0:00')
  })
})

describe('the status line while a sort runs', () => {
  test('names the start in short local time, in Title Case', () => {
    const line = sortingStatusLine('2026-12-01T14:47:00.000Z', 'en-US', 'UTC')
    expect(line.replace(/\s/gu, ' ')).toBe('Sorting Your Job Mail · Started 2:47 PM')
  })

  test('the running tooltip has the decided text', () => {
    expect(SORTING_MAIL_TOOLTIP).toBe(
      'Your agent is sorting your job mail in the background. It usually takes a few minutes. You can keep using the dashboard, and your inbox updates as threads move.',
    )
  })
})

describe('the last sorted line', () => {
  const sorted: MailSortRow = {
    id: 1, started_at: '2026-12-01T14:47:00.000Z', finished_at: '2026-12-01T15:14:00.000Z', source: 'dashboard', host: 'claude',
    outcome: 'sorted', applications: 3, rejections: 1, untouched: 246, detail: null, error: null,
  }

  test('adds the row\'s detail when the sort left more mail', () => {
    expect(sortedCountsLine({ ...sorted, detail: 'More mail left: sort again to continue' }))
      .toBe('Moved 3 to Applications, 1 to Rejections, left 246 untouched. More mail left: sort again to continue')
    expect(sortedCountsLine(sorted)).toBe('Moved 3 to Applications, 1 to Rejections, left 246 untouched')
  })
})

describe('the Sort Mail Log', () => {
  const entry = (fields: Partial<MailSortLogEntry> = {}): MailSortLogEntry => ({
    id: 1, started_at: '2026-12-01T08:00:00.000Z', finished_at: '2026-12-01T08:05:00.000Z', source: 'schedule', outcome: 'sorted',
    applications: 3, rejections: 1, untouched: 12, interviews: 1, assessments: 0, offers: 1, recruiters: 0, detail: null, error: null,
    searched_after: null, summary: 'sorted 3 applications, 1 rejection, 2 kept in the Inbox for you, 12 untouched', ...fields,
  })
  const LOCALE = 'en-US'
  const ZONE = 'UTC'

  test('names the window: the whole Inbox, or after the local date and time it searched from', () => {
    expect(sortWindowLabel(entry(), LOCALE, ZONE)).toBe(WHOLE_INBOX_LABEL)
    expect(sortWindowLabel(entry({ searched_after: '2026-11-30T07:00:00.000Z' }), LOCALE, ZONE)).toMatch(/^After Nov 30, 2026\D+7:00\s(AM)$/u)
    expect(sortStartedLabel(entry(), LOCALE, ZONE)).toMatch(/^Dec 1, 2026\D+8:00\s(AM)$/u)
  })

  test('labels the source and the result in Title Case, and an unfinished sort as Running', () => {
    expect(sortSourceLabel(entry())).toBe('Schedule')
    expect(sortSourceLabel(entry({ source: 'dashboard' }))).toBe('Dashboard')
    expect(sortResultLabel(entry())).toBe('Sorted')
    expect(sortResultLabel(entry({ outcome: 'no_mail_tool' }))).toBe('No Mail Connector')
    expect(sortResultLabel(entry({ outcome: 'wrong_account' }))).toBe('Wrong Account')
    expect(sortResultLabel(entry({ outcome: 'signed_out' }))).toBe('Signed Out')
    expect(sortResultLabel(entry({ outcome: 'failed' }))).toBe('Failed')
    expect(sortResultLabel(entry({ finished_at: null, outcome: null }))).toBe('Running')
  })

  test('counts a sorted run as the counts line does, with the kept threads summed, and nothing for any other run', () => {
    expect(sortLogCounts(entry())).toEqual({ applications: 3, rejections: 1, kept: 2, untouched: 12 })
    expect(sortLogCounts(entry({ interviews: undefined, offers: undefined }))).toEqual({ applications: 3, rejections: 1, kept: 0, untouched: 12 })
    expect(sortLogCounts(entry({ outcome: 'failed', applications: null }))).toBeNull()
    expect(sortLogCounts(entry({ finished_at: null, outcome: null }))).toBeNull()
  })

  test('details a sorted run that left mail, and why any other run did not sort; nothing while running', () => {
    expect(sortLogDetail(entry())).toBeNull()
    expect(sortLogDetail(entry({ detail: 'More mail is left for the next sort.' }))).toBe('More mail is left for the next sort.')
    expect(sortLogDetail(entry({ outcome: 'failed', error: 'the agent timed out' }))).toBe('the agent timed out')
    expect(sortLogDetail(entry({ outcome: 'no_mail_tool', detail: 'claude.ai Gmail: needs-auth', error: null }))).toBe('claude.ai Gmail: needs-auth')
    expect(sortLogDetail(entry({ finished_at: null, outcome: null }))).toBeNull()
  })

  test('the reload key changes when a sort starts or finishes', () => {
    const base = { lastSorted: null, startedAt: null, host: { id: 'claude', label: 'Claude Code' }, connectGuide: null, summary: null, signInFix: null, signInWarning: null, mailAccountSet: true }
    const open = { ...base, running: true, status: { last: { ...entry({ id: 2, finished_at: null, outcome: null }), host: 'claude' }, connected: null } }
    const done = { ...base, running: false, status: { last: { ...entry({ id: 2 }), host: 'claude' }, connected: true } }
    expect(mailSortLogKey(null)).not.toBe(mailSortLogKey(open))
    expect(mailSortLogKey(open)).not.toBe(mailSortLogKey(done))
    expect(mailSortLogKey(done)).toBe(mailSortLogKey({ ...done }))
  })

  test('titles, columns and the empty state are Title Case', () => {
    const titleCase = (text: string) => text.split(' ').every((word) => /^[A-Z]/.test(word))
    for (const text of [MAIL_SORT_LOG_TITLE, MAIL_SORT_LOG_EMPTY, WHOLE_INBOX_LABEL, ...MAIL_SORT_LOG_COLUMNS]) expect(titleCase(text)).toBe(true)
    expect(MAIL_SORT_LOG_TITLE).toBe('Sort Mail Log')
  })
})
