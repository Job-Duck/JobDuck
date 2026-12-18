import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { SKILL_FILE, SKILLS } from '../src/engine/common/assets'
import { MS_PER_SECOND } from '../src/engine/common/time'
import { type Db, openDb } from '../src/engine/db/client'
import {
  MAIL_SORT_ABANDONED_ERROR, MAIL_SORT_IN_FLIGHT_MS, MAIL_SORT_LOG_DEFAULT_LIMIT, MAIL_SORT_LOG_MAX_LIMIT, listMailSorts, MAIL_SORT_WINDOW_OVERLAP_MS, finishMailSort, lastMailSort, lastSuccessfulMailSort, mailSortStatus,
  mailSortWindow, startMailSort,
} from '../src/engine/db/mail-sorts'
import {
  MORE_MAIL_LEFT, NO_MAIL_TOOL_SENTENCE, NO_RESULT_LINE_ERROR, RESULT_MARKER, SORT_MAIL_JOBDUCK_TOOLS, SORT_MAIL_SKILL, WRONG_ACCOUNT_SENTENCE,
  gmailAfter, readSortMailOutcome, sortMailPrompt, sortMailSystemNote,
} from '../src/engine/mail/sort-mail'
import { MAIL_PRECHECK_TIMEOUT_MS, MAX_THREADS_PER_SORT, SORT_MAIL_TIMEOUT_MS } from '../src/engine/mail/sort-mail-budget'
import { type Sandbox, migratedDb, sandbox, sortCounts } from './helpers'
import { loadMigrations, migrate } from '../src/engine/db/migrate'

const HOST = 'claude'
const T0 = new Date('2026-01-05T08:00:00.000Z')
const later = (ms: number) => new Date(T0.getTime() + ms)
const SECRET_MAIL_TEXT = 'Subject: Your offer from Acme, salary attached'

describe('readSortMailOutcome', () => {
  test('reads the counts from the last valid result line', () => {
    const text = [
      'Sorted.',
      `${RESULT_MARKER} {"applications":1,"rejections":1,"untouched":1}`,
      'More notes.',
      `${RESULT_MARKER} {"applications":3,"rejections":2,"untouched":7}`,
      `${RESULT_MARKER} {"applications":-1,"rejections":2,"untouched":7}`,
      `${RESULT_MARKER} not json`,
    ].join('\n')
    expect(readSortMailOutcome(text)).toEqual({ outcome: 'sorted', ...sortCounts(sortCounts({ applications: 3, rejections: 2, untouched: 7 })), more: false })
  })

  test('reads the kept counts, and an older line without them as 0', () => {
    expect(readSortMailOutcome(`${RESULT_MARKER} {"applications":1,"rejections":0,"interviews":2,"assessments":1,`
      + '"offers":1,"recruiters":3,"untouched":4,"more":false}'))
      .toEqual({ outcome: 'sorted', ...sortCounts({ applications: 1, interviews: 2, assessments: 1, offers: 1, recruiters: 3, untouched: 4 }), more: false })
    expect(readSortMailOutcome(`${RESULT_MARKER} {"applications":2,"rejections":1,"untouched":5}`))
      .toEqual({ outcome: 'sorted', ...sortCounts({ applications: 2, rejections: 1, untouched: 5 }), more: false })
    expect(readSortMailOutcome(`${RESULT_MARKER} {"applications":2,"rejections":1,"untouched":5,"offers":-1}`).outcome).toBe('failed')
    expect(readSortMailOutcome(`${RESULT_MARKER} {"applications":2,"interviews":1,"untouched":5}`).outcome).toBe('failed')
  })

  test('accepts zero counts and ignores extra keys', () => {
    expect(readSortMailOutcome(`${RESULT_MARKER} {"applications":0,"rejections":0,"untouched":0,"note":"x"}`))
      .toEqual({ outcome: 'sorted', ...sortCounts(sortCounts({ applications: 0, rejections: 0, untouched: 0 })), more: false })
  })

  test('reads "more" leniently: only true is true, and missing or anything else is false', () => {
    const line = (more: string) => `${RESULT_MARKER} {"applications":1,"rejections":0,"untouched":249${more}}`
    expect(readSortMailOutcome(line(',"more":true'))).toEqual({ outcome: 'sorted', ...sortCounts(sortCounts({ applications: 1, rejections: 0, untouched: 249 })), more: true })
    for (const more of ['', ',"more":false', ',"more":"true"', ',"more":1', ',"more":null']) {
      expect(readSortMailOutcome(line(more))).toMatchObject({ outcome: 'sorted', more: false })
    }
  })

  test('rejects fractional, missing or string counts', () => {
    for (const json of ['{"applications":1.5,"rejections":0,"untouched":0}', '{"applications":1,"rejections":0}',
      '{"applications":"1","rejections":0,"untouched":0}', '[1,2,3]', 'null']) {
      expect(readSortMailOutcome(`${RESULT_MARKER} ${json}`).outcome).toBe('failed')
    }
  })

  test('reports no_mail_tool when the text holds the skill step 1 sentence', () => {
    expect(readSortMailOutcome(`Checking tools.\n${NO_MAIL_TOOL_SENTENCE}.`)).toEqual({ outcome: 'no_mail_tool', detail: null })
  })

  test('reports wrong_account when the text holds the wrong-account sentence, with no agent text kept', () => {
    expect(readSortMailOutcome(`Checked the Sent folder.\n${WRONG_ACCOUNT_SENTENCE}.`)).toEqual({ outcome: 'wrong_account', detail: null })
  })

  test('fails without copying the agent text into the error', () => {
    const outcome = readSortMailOutcome(SECRET_MAIL_TEXT)
    expect(outcome).toEqual({ outcome: 'failed', error: NO_RESULT_LINE_ERROR })
    expect(JSON.stringify(outcome)).not.toContain('Acme')
    expect(readSortMailOutcome('')).toEqual({ outcome: 'failed', error: NO_RESULT_LINE_ERROR })
  })
})

describe('the sort-mail prompt and skill', () => {
  test('the embedded skill contains the no-mail-tool sentence verbatim', () => {
    expect(SKILLS[SORT_MAIL_SKILL]![SKILL_FILE]).toContain(NO_MAIL_TOOL_SENTENCE)
  })

  test('the prompt names the skill, the result line and the step 1 sentence for both sources', () => {
    for (const source of ['dashboard', 'schedule'] as const) {
      const prompt = sortMailPrompt(source, 7, null)
      expect(prompt).toContain(SORT_MAIL_SKILL)
      expect(prompt).toContain(`${RESULT_MARKER} {"applications":<n>,"rejections":<n>,"interviews":<n>,"assessments":<n>,`
        + '"offers":<n>,"recruiters":<n>,"untouched":<n>,"more":true|false}')
      expect(prompt).toContain(NO_MAIL_TOOL_SENTENCE)
      expect(prompt).toContain('never a browser')
      expect(prompt).toContain('never ask a question')
      expect(prompt).toContain('Job Duck already checked that the track module is on')
      expect(prompt).toContain('skip the skill\'s get_settings check')
    }
    expect(sortMailPrompt('dashboard', 7, null)).not.toBe(sortMailPrompt('schedule', 7, null))
  })

  test('the prompt carries the sort id, the whole-Inbox search, the body-read rule and the record rule', () => {
    const prompt = sortMailPrompt('dashboard', 42, null)
    expect(prompt).toContain("This run's sort_id is 42")
    expect(prompt).not.toContain('sort_id is 7')
    expect(prompt).toContain('Search the whole Inbox page by page')
    expect(prompt).toContain('check_mail_threads')
    expect(prompt).toContain('Read every thread body with the get_thread tool in PLAIN_TEXT before classifying it')
    expect(prompt).toContain('the subject and snippet never decide a label')
    expect(prompt).toContain('body_not_read')
    expect(prompt).toContain('Record every thread you read with record_mail_threads')
    expect(prompt).toContain('counting only the threads you read this run')
  })

  test('the run may call check_account and is told to check the Applications mail account before anything else', () => {
    expect(SORT_MAIL_JOBDUCK_TOOLS).toContain('check_account')
    for (const source of ['dashboard', 'schedule'] as const) {
      const prompt = sortMailPrompt(source, 5, null)
      expect(prompt).toContain("Follow the skill's step 2 before anything else")
      expect(prompt).toContain('read the From address of the newest message in the Sent folder')
      expect(prompt).toContain('call check_account with page applications, channel mail and that address as observed')
      expect(prompt).toContain(`On any answer but match, search, read and move nothing, and end with exactly this sentence: ${WRONG_ACCOUNT_SENTENCE}`)
      expect(prompt.indexOf('check_account')).toBeLessThan(prompt.indexOf('Search the whole Inbox'))
    }
  })

  test('the prompt caps the threads a run reads at MAX_THREADS_PER_SORT and says the next sort continues', () => {
    const prompt = sortMailPrompt('schedule', 3, null)
    expect(prompt).toContain(`The thread limit for this run is ${MAX_THREADS_PER_SORT}`)
    expect(prompt).toContain(`once you have read ${MAX_THREADS_PER_SORT} threads, read no new ones`)
    expect(prompt).toContain('the next sort continues with the rest')
    expect(prompt).toContain('"more" is true when threads check_mail_threads returned were left unread at the limit')
  })

  test('with a window the prompt searches only mail after it with the Gmail after: term in epoch seconds, never the whole Inbox', () => {
    const window = '2026-01-05T07:00:00.500Z'
    expect(gmailAfter(window)).toBe(Math.floor(Date.parse(window) / MS_PER_SECOND))
    const prompt = sortMailPrompt('schedule', 9, window)
    expect(prompt).toContain(`after:${gmailAfter(window)}`)
    expect(prompt).not.toContain('Search the whole Inbox')
    expect(prompt).not.toContain('no date window')
    expect(prompt).toContain('check_mail_threads')
    expect(prompt.indexOf('check_account')).toBeLessThan(prompt.indexOf(`after:${gmailAfter(window)}`))
  })

  test('the skill and its mail-hosts reference tell a chat run to take the window from get_mail_sort_window', () => {
    const skill = SKILLS[SORT_MAIL_SKILL]![SKILL_FILE]!
    const reference = SKILLS[SORT_MAIL_SKILL]!['references/mail-hosts.md']!
    expect(skill).toContain('get_mail_sort_window')
    expect(reference).toContain('after:')
    expect(reference).toContain('gmail_after')
  })

  test('the skill tells the agent to stop at a thread limit the run gives', () => {
    expect(SKILLS[SORT_MAIL_SKILL]![SKILL_FILE]).toContain('When the run gives a thread limit, stop reading new threads once you reach it; the next sort continues with the rest.')
  })

  test('the system note is the skill without its front matter', () => {
    const note = sortMailSystemNote()
    expect(note.startsWith('# Sort job mail')).toBe(true)
    expect(note).not.toContain('name: jobduck-sort-mail')
    expect(note).toContain(NO_MAIL_TOOL_SENTENCE)
  })

  test('the system note embeds the mail-hosts reference, so the run needs no Read', () => {
    const reference = SKILLS[SORT_MAIL_SKILL]?.['references/mail-hosts.md']
    expect(reference).toBeDefined()
    const note = sortMailSystemNote()
    expect(note).toContain(reference!.trim())
    expect(note).toContain('in:inbox -label:"Job Duck/Applications" -label:"Job Duck/Rejections"')
    expect(note).not.toContain('newer_than:')
    expect(note).toContain('THREAD_VIEW_SUMMARY')
    expect(note).toContain('messageFormat: PLAIN_TEXT')
    expect(note).toContain('Label ids.')
  })
})

describe('mail_sorts store', () => {
  let box: Sandbox
  let db: Db

  beforeEach(() => {
    box = sandbox()
    db = migratedDb(box.home)
  })

  afterEach(() => {
    db.close()
    box.cleanup()
  })

  const start = (now: Date, source: 'dashboard' | 'schedule' = 'dashboard') => {
    const result = startMailSort(db, { source, host: HOST, now })
    if (!('started' in result)) throw new Error('expected a started sort')
    return result.started
  }

  test('records source, host, outcome and counts', () => {
    const started = start(T0, 'schedule')
    expect(started).toMatchObject({ source: 'schedule', host: HOST, outcome: null, finished_at: null })
    const finished = finishMailSort(db, started.id, {
      finishedAt: later(MS_PER_SECOND).toISOString(),
      outcome: { outcome: 'sorted', ...sortCounts(sortCounts({ applications: 4, rejections: 2, untouched: 9 })) },
    })
    expect(finished).toMatchObject({
      source: 'schedule', host: HOST, outcome: 'sorted', applications: 4, rejections: 2, untouched: 9, error: null,
    })
    expect(lastMailSort(db)).toEqual(finished)
    expect(lastSuccessfulMailSort(db)).toEqual(finished)
  })

  test('a finished sort stores the kept counts', () => {
    const finished = finishMailSort(db, start(T0).id, {
      finishedAt: later(MS_PER_SECOND).toISOString(),
      outcome: { outcome: 'sorted', ...sortCounts({ applications: 1, interviews: 2, assessments: 1, offers: 1, recruiters: 3 }) },
    })
    expect(finished).toMatchObject({ applications: 1, rejections: 0, interviews: 2, assessments: 1, offers: 1, recruiters: 3, untouched: 0 })
  })

  test('a sort that left more mail keeps MORE_MAIL_LEFT as its detail; one that did not keeps none', () => {
    const more = finishMailSort(db, start(T0).id, {
      finishedAt: later(MS_PER_SECOND).toISOString(),
      outcome: { outcome: 'sorted', ...sortCounts(sortCounts({ applications: 1, rejections: 0, untouched: 249 })), more: true },
    })
    expect(more).toMatchObject({ outcome: 'sorted', untouched: 249, detail: MORE_MAIL_LEFT, error: null })
    expect(MORE_MAIL_LEFT).toBe('More mail left: sort again to continue')
    const done = finishMailSort(db, start(later(2 * MS_PER_SECOND)).id, {
      finishedAt: later(3 * MS_PER_SECOND).toISOString(),
      outcome: { outcome: 'sorted', ...sortCounts(sortCounts({ applications: 0, rejections: 0, untouched: 4 })), more: false },
    })
    expect(done.detail).toBeNull()
  })

  test('a sort stays in flight for longer than its precheck and run can take', () => {
    expect(MAIL_SORT_IN_FLIGHT_MS).toBeGreaterThan(MAIL_PRECHECK_TIMEOUT_MS + SORT_MAIL_TIMEOUT_MS)
  })

  test('records a failed sort with its error and no counts', () => {
    const started = start(T0)
    const finished = finishMailSort(db, started.id, {
      finishedAt: later(MS_PER_SECOND).toISOString(), outcome: { outcome: 'failed', error: NO_RESULT_LINE_ERROR },
    })
    expect(finished).toMatchObject({ outcome: 'failed', error: NO_RESULT_LINE_ERROR, applications: null })
    expect(lastSuccessfulMailSort(db)).toBeUndefined()
  })

  test('refuses a second start while one is in flight, and closes an abandoned one', () => {
    const first = start(T0)
    const refused = startMailSort(db, { source: 'schedule', host: HOST, now: later(MAIL_SORT_IN_FLIGHT_MS - MS_PER_SECOND) })
    expect(refused).toEqual({ inFlight: first })
    const next = start(later(MAIL_SORT_IN_FLIGHT_MS))
    expect(next.id).not.toBe(first.id)
    const abandoned = db.prepare('SELECT * FROM mail_sorts WHERE id = ?').get(first.id) as Record<string, unknown>
    expect(abandoned).toMatchObject({ outcome: 'failed', error: MAIL_SORT_ABANDONED_ERROR })
  })

  test('a finished sort does not block the next one', () => {
    const first = start(T0)
    finishMailSort(db, first.id, { finishedAt: later(MS_PER_SECOND).toISOString(), outcome: { outcome: 'no_mail_tool', detail: null } })
    expect('started' in startMailSort(db, { source: 'dashboard', host: HOST, now: later(2 * MS_PER_SECOND) })).toBe(true)
  })

  test('mailSortStatus: null before any finished run, false after no_mail_tool until a newer sorted run', () => {
    expect(mailSortStatus(db)).toEqual({ last: null, connected: null })
    const running = start(T0)
    expect(mailSortStatus(db)).toEqual({ last: running, connected: null })

    finishMailSort(db, running.id, { finishedAt: later(MS_PER_SECOND).toISOString(), outcome: { outcome: 'no_mail_tool', detail: null } })
    expect(mailSortStatus(db).connected).toBe(false)

    const failed = start(later(2 * MS_PER_SECOND))
    finishMailSort(db, failed.id, { finishedAt: later(3 * MS_PER_SECOND).toISOString(), outcome: { outcome: 'failed', error: NO_RESULT_LINE_ERROR } })
    expect(mailSortStatus(db).connected).toBe(false)

    const sorted = start(later(4 * MS_PER_SECOND))
    finishMailSort(db, sorted.id, {
      finishedAt: later(5 * MS_PER_SECOND).toISOString(), outcome: { outcome: 'sorted', ...sortCounts(sortCounts({ applications: 0, rejections: 0, untouched: 1 })) },
    })
    expect(mailSortStatus(db)).toMatchObject({ last: { id: sorted.id, outcome: 'sorted' }, connected: true })

    const lost = start(later(6 * MS_PER_SECOND))
    finishMailSort(db, lost.id, { finishedAt: later(7 * MS_PER_SECOND).toISOString(), outcome: { outcome: 'no_mail_tool', detail: null } })
    expect(mailSortStatus(db).connected).toBe(false)
  })

  test('the schema refuses an unknown source or outcome', () => {
    expect(() => db.prepare("INSERT INTO mail_sorts (started_at, source, host) VALUES ('x', 'cron', 'claude')").run()).toThrow()
    expect(() => db.prepare("INSERT INTO mail_sorts (started_at, source, host, outcome) VALUES ('x', 'dashboard', 'claude', 'ok')").run()).toThrow()
  })
})

describe('the mail sort window', () => {
  let box: Sandbox
  let db: Db

  beforeEach(() => {
    box = sandbox()
    db = migratedDb(box.home)
  })

  afterEach(() => {
    db.close()
    box.cleanup()
  })

  const start = (now: Date) => {
    const result = startMailSort(db, { source: 'dashboard', host: HOST, now })
    if (!('started' in result)) throw new Error('expected a started sort')
    return result.started
  }
  const sorted = (more: boolean) => ({ outcome: 'sorted' as const, ...sortCounts({ untouched: 1 }), more })
  const finish = (id: number, at: Date, outcome: Parameters<typeof finishMailSort>[2]['outcome']) =>
    finishMailSort(db, id, { finishedAt: at.toISOString(), outcome })

  test('is null with no earlier sort, and the first sort stores a null searched_after', () => {
    expect(mailSortWindow(db)).toBeNull()
    expect(start(T0).searched_after).toBeNull()
  })

  test('starts at a complete sorted run\'s start minus the overlap', () => {
    const first = start(T0)
    finish(first.id, later(MS_PER_SECOND), sorted(false))
    const expected = new Date(T0.getTime() - MAIL_SORT_WINDOW_OVERLAP_MS).toISOString()
    expect(MAIL_SORT_WINDOW_OVERLAP_MS).toBe(60 * 60 * MS_PER_SECOND)
    expect(mailSortWindow(db)).toBe(expected)
    expect(start(later(2 * MS_PER_SECOND)).searched_after).toBe(expected)
  })

  test('failed, signed-out, wrong-account, no-mail-tool and abandoned runs never move it', () => {
    for (const outcome of [
      { outcome: 'failed' as const, error: NO_RESULT_LINE_ERROR },
      { outcome: 'signed_out' as const, detail: null },
      { outcome: 'wrong_account' as const, detail: null },
      { outcome: 'no_mail_tool' as const, detail: null },
    ]) {
      const run = start(later(0))
      finish(run.id, later(MS_PER_SECOND), outcome)
      expect(mailSortWindow(db)).toBeNull()
    }
    const done = start(later(10 * MS_PER_SECOND))
    finish(done.id, later(11 * MS_PER_SECOND), sorted(false))
    const window = mailSortWindow(db)
    const lost = start(later(20 * MS_PER_SECOND))
    finish(lost.id, later(21 * MS_PER_SECOND), { outcome: 'failed', error: NO_RESULT_LINE_ERROR })
    start(later(30 * MS_PER_SECOND))
    const afterAbandoned = start(later(30 * MS_PER_SECOND + MAIL_SORT_IN_FLIGHT_MS))
    expect(afterAbandoned.searched_after).toBe(window)
  })

  test('after a sorted run that stopped at the thread limit, the next sort keeps that run\'s window, null included', () => {
    const whole = start(T0)
    finish(whole.id, later(MS_PER_SECOND), sorted(true))
    expect(mailSortWindow(db)).toBeNull()
    const again = start(later(2 * MS_PER_SECOND))
    expect(again.searched_after).toBeNull()
    finish(again.id, later(3 * MS_PER_SECOND), sorted(false))
    const window = new Date(later(2 * MS_PER_SECOND).getTime() - MAIL_SORT_WINDOW_OVERLAP_MS).toISOString()
    const limited = start(later(4 * MS_PER_SECOND))
    expect(limited.searched_after).toBe(window)
    finish(limited.id, later(5 * MS_PER_SECOND), sorted(true))
    expect(start(later(6 * MS_PER_SECOND)).searched_after).toBe(window)
  })

  test('a sorted run from before migration 034 never sets it: the next sort searches the whole Inbox, the one after gets the normal window', () => {
    db.close()
    db = openDb(':memory:')
    migrate(db, loadMigrations().filter((m) => m.version <= 33))
    db.prepare(`INSERT INTO mail_sorts (started_at, finished_at, source, host, outcome, applications, rejections, untouched)
      VALUES (?, ?, 'dashboard', 'claude', 'sorted', 1, 0, 3)`).run(later(-MS_PER_SECOND).toISOString(), T0.toISOString())
    expect(migrate(db)).toEqual([34])

    expect(mailSortWindow(db)).toBeNull()
    const first = start(T0)
    expect(first.searched_after).toBeNull()
    expect(first.window_recorded).toBe(1)
    finish(first.id, later(MS_PER_SECOND), sorted(false))

    const expected = new Date(T0.getTime() - MAIL_SORT_WINDOW_OVERLAP_MS).toISOString()
    expect(mailSortWindow(db)).toBe(expected)
    expect(start(later(2 * MS_PER_SECOND)).searched_after).toBe(expected)
  })
})

describe('the mail sort log', () => {
  let box: Sandbox
  let db: Db

  beforeEach(() => {
    box = sandbox()
    db = migratedDb(box.home)
  })

  afterEach(() => {
    db.close()
    box.cleanup()
  })

  const insert = (startedAt: string) =>
    db.prepare("INSERT INTO mail_sorts (started_at, source, host, finished_at, outcome) VALUES (?, 'schedule', ?, ?, 'failed')")
      .run(startedAt, HOST, startedAt)

  test('is empty before any sort', () => {
    expect(listMailSorts(db)).toEqual([])
  })

  test('lists sorts newest first, the later id first on a tie, with their window and counts', () => {
    const first = startMailSort(db, { source: 'schedule', host: HOST, now: T0 })
    if (!('started' in first)) throw new Error('expected a started sort')
    finishMailSort(db, first.started.id, { finishedAt: later(MS_PER_SECOND).toISOString(), outcome: { outcome: 'sorted', ...sortCounts({ applications: 2, untouched: 4 }), more: false } })
    const second = startMailSort(db, { source: 'dashboard', host: HOST, now: later(MAIL_SORT_IN_FLIGHT_MS * 2) })
    if (!('started' in second)) throw new Error('expected a started sort')
    insert(second.started.started_at)
    const log = listMailSorts(db)
    expect(log.map((sort) => sort.id)).toEqual([3, second.started.id, first.started.id])
    expect(log[1]).toMatchObject({ source: 'dashboard', finished_at: null, searched_after: new Date(T0.getTime() - MAIL_SORT_WINDOW_OVERLAP_MS).toISOString() })
    expect(log[2]).toMatchObject({ outcome: 'sorted', applications: 2, untouched: 4, searched_after: null })
  })

  test('lists the default limit unless asked, and never more than the maximum or fewer than one', () => {
    expect(MAIL_SORT_LOG_DEFAULT_LIMIT).toBeLessThan(MAIL_SORT_LOG_MAX_LIMIT)
    for (let index = 0; index < MAIL_SORT_LOG_MAX_LIMIT + 5; index += 1) insert(new Date(T0.getTime() + index * MS_PER_SECOND).toISOString())
    const all = listMailSorts(db, MAIL_SORT_LOG_MAX_LIMIT + 5)
    expect(all).toHaveLength(MAIL_SORT_LOG_MAX_LIMIT)
    expect(all[0]!.started_at).toBe(new Date(T0.getTime() + (MAIL_SORT_LOG_MAX_LIMIT + 4) * MS_PER_SECOND).toISOString())
    expect(listMailSorts(db)).toHaveLength(MAIL_SORT_LOG_DEFAULT_LIMIT)
    expect(listMailSorts(db, 3)).toHaveLength(3)
    expect(listMailSorts(db, 0)).toHaveLength(1)
    expect(listMailSorts(db, Number.NaN)).toHaveLength(MAIL_SORT_LOG_DEFAULT_LIMIT)
  })
})
