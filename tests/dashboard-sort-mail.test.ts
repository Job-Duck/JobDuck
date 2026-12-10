import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  MAIL_NOT_CONNECTED_LABEL, type MailSortRow, type MailSortView, SORTING_MAIL_LABEL, SORT_MAIL_LABEL, mailSortNotice, signInWarningLine,
  sortMailBusy, sortMailButtonLabel, sortedCountsLine,
} from '../web/src/lib/mail-sort'

const GUIDE = { url: 'https://example.com/connect-mail', steps: 'Open the connectors page and connect Gmail.' }

const row = (fields: Partial<MailSortRow> = {}): MailSortRow => ({
  id: 1, started_at: '2026-12-01T08:00:00.000Z', finished_at: '2026-12-01T08:05:00.000Z', source: 'dashboard', host: 'claude',
  outcome: 'sorted', applications: 3, rejections: 1, untouched: 12, detail: null, error: null, ...fields,
})

const view = (fields: Partial<MailSortView> = {}): MailSortView => ({
  status: { last: null, connected: null }, lastSorted: null, running: false, host: { id: 'claude', label: 'Claude Code' },
  connectGuide: GUIDE, summary: null, signInFix: null, signInWarning: null, ...fields,
})

const SORTED = row()
const NO_TOOL = row({ id: 2, outcome: 'no_mail_tool', applications: null, rejections: null, untouched: null, detail: 'claude.ai Gmail: needs-auth' })

describe('the Sort Mail button label', () => {
  test('reads Sort Mail before any sort and after a sorted one', () => {
    expect(sortMailButtonLabel(null, false)).toBe(SORT_MAIL_LABEL)
    expect(sortMailButtonLabel(view(), false)).toBe('Sort Mail')
    expect(sortMailButtonLabel(view({ status: { last: SORTED, connected: true } }), false)).toBe('Sort Mail')
  })

  test('reads Sorting Mail… and is busy while starting or running', () => {
    expect(sortMailButtonLabel(view(), true)).toBe(SORTING_MAIL_LABEL)
    expect(sortMailButtonLabel(view({ running: true, status: { last: NO_TOOL, connected: false } }), false)).toBe('Sorting Mail…')
    expect(sortMailBusy(view({ running: true }), false)).toBe(true)
    expect(sortMailBusy(view(), true)).toBe(true)
    expect(sortMailBusy(view(), false)).toBe(false)
  })

  test('reads Mail Not Connected while the store says not connected, and stays clickable', () => {
    const notConnected = view({ status: { last: NO_TOOL, connected: false } })
    expect(sortMailButtonLabel(notConnected, false)).toBe(MAIL_NOT_CONNECTED_LABEL)
    expect(sortMailBusy(notConnected, false)).toBe(false)
    const failedSince = view({ status: { last: row({ id: 3, outcome: 'failed', error: 'x' }), connected: false } })
    expect(sortMailButtonLabel(failedSince, false)).toBe('Mail Not Connected')
  })

  test('every label is Title Case', () => {
    for (const label of [SORT_MAIL_LABEL, SORTING_MAIL_LABEL, MAIL_NOT_CONNECTED_LABEL]) {
      expect(label.split(' ').every((word) => /^\p{Lu}/u.test(word))).toBe(true)
    }
  })
})

describe('the sorted counts line', () => {
  test('names the moved and untouched counts', () => {
    expect(sortedCountsLine(SORTED)).toBe('Moved 3 to Applications, 1 to Rejections, left 12 untouched')
    expect(sortedCountsLine(row({ applications: 0, rejections: 0, untouched: 0 }))).toBe('Moved 0 to Applications, 0 to Rejections, left 0 untouched')
  })
})

describe('the notice after a sort that did not sort', () => {
  test('none before any sort, after a sorted run, or while one runs', () => {
    expect(mailSortNotice(view())).toBeNull()
    expect(mailSortNotice(view({ status: { last: SORTED, connected: true }, lastSorted: SORTED }))).toBeNull()
    expect(mailSortNotice(view({ running: true, status: { last: NO_TOOL, connected: false } }))).toBeNull()
  })

  test('no_mail_tool names the agent, adds the detail and links the host guide', () => {
    const notice = mailSortNotice(view({ status: { last: NO_TOOL, connected: false }, lastSorted: SORTED }))
    expect(notice).toEqual({
      kind: 'no_mail_tool',
      message: "Claude Code has no mail connector, so Job Duck can't sort your mail.",
      detail: 'claude.ai Gmail: needs-auth',
      guide: GUIDE,
    })
    expect(JSON.stringify(notice).toLowerCase()).not.toContain('password')
  })

  test('signed_out shows the sign-in fix, and failed shows the summary', () => {
    const signedOut = view({ status: { last: row({ outcome: 'signed_out' }), connected: true }, signInFix: 'Run claude auth login in a terminal, then try again.' })
    expect(mailSortNotice(signedOut)).toEqual({
      kind: 'signed_out', message: "Claude Code is signed out, so Job Duck can't sort your mail. Run claude auth login in a terminal, then try again.",
    })
    const failed = view({ status: { last: row({ outcome: 'failed', error: 'the sort-mail run exited with code 1' }), connected: null }, summary: 'failed: the sort-mail run exited with code 1' })
    expect(mailSortNotice(failed)).toEqual({ kind: 'failed', message: 'Last mail sort: failed: the sort-mail run exited with code 1' })
  })

  test('an expiring sign-in is a quiet warning line', () => {
    expect(signInWarningLine(view())).toBeNull()
    expect(signInWarningLine(view({ signInWarning: 'Run claude auth login in a terminal, then try again.' })))
      .toBe("Claude Code's sign-in ends soon. Run claude auth login in a terminal, then try again.")
  })
})

describe('the Applications page', () => {
  const web = join(import.meta.dir, '..', 'web', 'src')
  const read = (...path: string[]) => readFileSync(join(web, ...path), 'utf8')

  test('puts the Sort Mail button next to the page Settings button and the status under the header', () => {
    const page = read('views', 'applications', 'applications-view.tsx')
    expect(page).toContain('<SortMailButton state={mailSort} />\n          <PageSettingsButton tab="applications" />')
    expect(page).toContain('<SortMailStatus view={mailSort.view} />')
  })

  test('shows the no-connector message inline with a How To Connect link, never as a card, and never asks for a password', () => {
    const component = read('views', 'applications', 'sort-mail-button.tsx')
    expect(component).toContain('How To Connect')
    expect(component).toContain('target="_blank" rel="noreferrer"')
    expect(component).not.toContain('Card')
    expect(component.toLowerCase()).not.toContain('password')
    expect(component).toContain('MailIcon')
  })
})
