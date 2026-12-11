import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, TEST_MAIL_ACCOUNT, migratedDb, sandbox } from './helpers'
import type { Db } from '../src/engine/db/client'
import { permissionsPath } from '../src/engine/common/paths'
import { lastMailSort } from '../src/engine/db/mail-sorts'
import { createMailSorter } from '../src/dashboard/mail-sort'
import type { HostRunner } from '../src/engine/schedule/system'
import {
  MAIL_ACCOUNT_NOT_SET_TOOLTIP, MAIL_NOT_CONNECTED_LABEL, type MailSortRow, type MailSortView, SORTING_MAIL_LABEL, SORT_MAIL_LABEL,
  WRONG_ACCOUNT_MESSAGE, mailSortNotice, signInWarningLine, sortMailBlocked, sortMailBusy, sortMailButtonLabel, sortedCountsLine,
} from '../web/src/lib/mail-sort'

const GUIDE = { url: 'https://example.com/connect-mail', steps: 'Open the connectors page and connect Gmail.' }

const row = (fields: Partial<MailSortRow> = {}): MailSortRow => ({
  id: 1, started_at: '2026-12-01T08:00:00.000Z', finished_at: '2026-12-01T08:05:00.000Z', source: 'dashboard', host: 'claude',
  outcome: 'sorted', applications: 3, rejections: 1, untouched: 12, detail: null, error: null, ...fields,
})

const view = (fields: Partial<MailSortView> = {}): MailSortView => ({
  status: { last: null, connected: null }, lastSorted: null, running: false, startedAt: null, host: { id: 'claude', label: 'Claude Code' },
  connectGuide: GUIDE, summary: null, signInFix: null, signInWarning: null, mailAccountSet: true, ...fields,
})

const SORTED = row()
const NO_TOOL = row({ id: 2, outcome: 'no_mail_tool', applications: null, rejections: null, untouched: null, detail: 'claude.ai Gmail: needs-auth' })

describe('the Sort Mail button label', () => {
  test('reads Sort Mail before any sort and after a sorted one', () => {
    expect(sortMailButtonLabel(null, false)).toBe(SORT_MAIL_LABEL)
    expect(sortMailButtonLabel(view(), false)).toBe('Sort Mail')
    expect(sortMailButtonLabel(view({ status: { last: SORTED, connected: true } }), false)).toBe('Sort Mail')
  })

  test('reads Sorting… with the time elapsed since the server start, and is busy while starting or running', () => {
    const startedAt = '2026-12-01T08:00:00.000Z'
    const at = (seconds: number) => Date.parse(startedAt) + seconds * 1000
    expect(sortMailButtonLabel(view(), true, at(10))).toBe(`${SORTING_MAIL_LABEL} 0:00`)
    expect(sortMailButtonLabel(view({ running: true, startedAt, status: { last: NO_TOOL, connected: false } }), false, at(45))).toBe('Sorting… 0:45')
    expect(sortMailButtonLabel(view({ running: true, startedAt }), true, at(108))).toBe('Sorting… 1:48')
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

  test('is blocked while no mail account is set, unless a sort is already running', () => {
    expect(sortMailBlocked(null, false)).toBe(false)
    expect(sortMailBlocked(view(), false)).toBe(false)
    expect(sortMailBlocked(view({ mailAccountSet: false }), false)).toBe(true)
    expect(sortMailBlocked(view({ mailAccountSet: false, running: true }), false)).toBe(false)
    expect(sortMailBlocked(view({ mailAccountSet: false }), true)).toBe(false)
  })

  test('the blocked tooltip says where to set the mail account, with the Settings tab in Title Case', () => {
    expect(MAIL_ACCOUNT_NOT_SET_TOOLTIP).toBe('Set your mail account in Applications Settings to sort mail')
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

  test('wrong_account says nothing moved and names both fixes', () => {
    const wrong = view({ status: { last: row({ outcome: 'wrong_account', applications: null, rejections: null, untouched: null }), connected: true } })
    expect(mailSortNotice(wrong)).toEqual({ kind: 'wrong_account', message: WRONG_ACCOUNT_MESSAGE })
    expect(WRONG_ACCOUNT_MESSAGE).toContain('moved nothing')
    expect(WRONG_ACCOUNT_MESSAGE).toContain('Set the account in Applications Settings')
    expect(WRONG_ACCOUNT_MESSAGE).toContain('sign the connector in to that account')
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

  test('disables the button while blocked, with the blocked tooltip, and shows the wrong-account notice as an alert', () => {
    const component = read('views', 'applications', 'sort-mail-button.tsx')
    expect(component).toContain('disabled={busy || blocked}')
    expect(component).toContain('{busy ? SORTING_MAIL_TOOLTIP : MAIL_ACCOUNT_NOT_SET_TOOLTIP}')
    expect(component).toContain("notice?.kind === 'wrong_account'")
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

describe('the startedAt the mail sort view reports', () => {
  let box: Sandbox | undefined
  let db: Db | undefined
  afterEach(() => {
    db?.close()
    box?.cleanup()
    db = undefined
    box = undefined
  })

  test("is the open row's started_at while the fake runner runs, and null once it ends", async () => {
    box = sandbox()
    db = migratedDb(box.home)
    writeFileSync(permissionsPath(box.home), `[modules]\ntrack = true\n\n[track]\nmail_account = "${TEST_MAIL_ACCOUNT}"\n\n[schedule]\nhost = "claude"\n`)
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    let calls = 0
    const runHost: HostRunner = async () => {
      calls += 1
      await gate
      return { exitCode: 0, timedOut: false, output: '', stdout: '', stderr: '' }
    }
    const sorter = createMailSorter({ db, home: box.home, workspace: box.workspace, options: { runHost }, out: () => undefined })
    type Body = { running: boolean; startedAt: string | null }

    expect((sorter.view().body as Body).startedAt).toBeNull()
    sorter.start()
    for (let tries = 0; calls === 0 && tries < 200; tries += 1) await Bun.sleep(5)
    const open = lastMailSort(db)!
    expect(open.finished_at).toBeNull()
    expect(sorter.view().body).toMatchObject({ running: true, startedAt: open.started_at })

    release()
    let body = sorter.view().body as Body
    for (let tries = 0; body.running && tries < 200; tries += 1) {
      await Bun.sleep(5)
      body = sorter.view().body as Body
    }
    expect(body).toMatchObject({ running: false, startedAt: null })
    expect(lastMailSort(db)!.finished_at).not.toBeNull()
  })
})
