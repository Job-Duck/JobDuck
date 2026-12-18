import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, TEST_MAIL_ACCOUNT, migratedDb, recordReportedThreads, sandbox, sortCounts } from './helpers'
import { openDb } from '../src/engine/db/client'
import { loadMigrations, migrate } from '../src/engine/db/migrate'
import {
  CLAUDE_FLAGS, CLAUDE_GMAIL_CONNECTOR, CLAUDE_MAIL_DENIED_BUILTINS, CLAUDE_OAUTH_TOKEN_VAR, CLAUDE_SIGN_IN_FIX, CLAUDE_SUBAGENT_TOOLS,
  claudeMailJobDuckTools,
} from '../src/adapters/claude-code'
import { HOST_DIRECTORY } from '../src/adapters/registry'
import { BYTES_PER_MIB } from '../src/engine/common/bytes'
import { MS_PER_MINUTE, MS_PER_SECOND } from '../src/engine/common/time'
import {
  MAX_THREADS_PER_SORT, MEASURED_SECONDS_PER_THREAD, PER_THREAD_SAFETY_FACTOR, SORT_MAIL_SETUP_SECONDS,
} from '../src/engine/mail/sort-mail-budget'
import { DEFAULT_TIMEOUT_MS } from '../src/engine/schedule/run'
import { MAIL_SORT_WINDOW_OVERLAP_MS, type MailSort, finishMailSort, startMailSort } from '../src/engine/db/mail-sorts'
import { countThreadsForSort, listNeedsYou, recordMailThreads } from '../src/engine/db/mail-threads'
import {
  MAIL_ACCOUNT_NOT_SET_ERROR, MAIL_PRECHECK_TIMEOUT_MS, NO_INIT_ERROR, sortTimedOutError, SORT_MAIL_STOPPED_ERROR, SORT_MAIL_TIMEOUT_MS, type SortMailRun, TRACK_MODULE_OFF_ERROR, cannotSortMailError, deniedJobDuckToolsError,
  describeMailSort, runSortMail,
} from '../src/engine/mail/run-sort-mail'
import { MORE_MAIL_LEFT, gmailAfter, type MailSortCounts, type MailSortSource, WRONG_ACCOUNT_SENTENCE } from '../src/engine/mail/sort-mail'
import { dbPath, settingsPath } from '../src/engine/common/paths'
import { readStoredSettings, writeSettings } from '../src/engine/settings/settings'
import { NO_RESULT_LINE_ERROR, RESULT_MARKER } from '../src/engine/mail/sort-mail'
import { HOST_OUTPUT_TAIL_BYTES, type HostRunOptions, type HostRunner, spawnHost } from '../src/engine/schedule/system'

let box: Sandbox
beforeEach(() => {
  box = sandbox()
  setTrack(true)
})
afterEach(() => box.cleanup())

function setTrack(track: boolean, mailAccount = TEST_MAIL_ACCOUNT) {
  mkdirSync(box.home, { recursive: true })
  const stored = readStoredSettings(settingsPath(box.home))
  writeSettings({
    ...stored.settings, modules: { ...stored.settings.modules, track }, track: { ...stored.settings.track, mail_account: mailAccount },
  }, stored.revision, settingsPath(box.home))
}

const gmail = (tool: string) => `mcp__claude_ai_Gmail__${tool}`
const ALLOWED = CLAUDE_GMAIL_CONNECTOR.tools.map(gmail)
const EMAIL_TEXT = 'Subject: Your application to Acme was received, jane@example.com'

const initLine = (status: string) => JSON.stringify({
  type: 'system', subtype: 'init', session_id: 's1',
  mcp_servers: [{ name: 'claude.ai Gmail', status }],
  tools: ['Read', 'Agent', ...[...CLAUDE_GMAIL_CONNECTOR.tools, 'send_message', 'trash_thread'].map(gmail)],
})
const resultLine = (result: string, denials: object[] = []) =>
  JSON.stringify({ type: 'result', result, permission_denials: denials })
const SORTED = `${EMAIL_TEXT}\n${RESULT_MARKER} {"applications":3,"rejections":1,"untouched":12}`

interface Script {
  stdout?: string
  stderr?: string
  exitCode?: number | null
  timedOut?: boolean
  throws?: string
  /** What the fake agent records for the sort, instead of exactly what it reports. */
  recorded?: MailSortCounts
  /** Runs against the open sort instead of the default recording. */
  record?: (db: ReturnType<typeof migratedDb>, sortId: number) => void
}

interface Call {
  argv: string[]
  options: HostRunOptions
}

function recordInOpenSort(home: string | undefined, record: NonNullable<Script['record']>): void {
  if (home === undefined) throw new Error('the fake host got no JOBDUCK_HOME')
  const db = migratedDb(home)
  try {
    const open = db.prepare('SELECT id FROM mail_sorts WHERE finished_at IS NULL ORDER BY id DESC LIMIT 1').get() as { id: number }
    record(db, open.id)
  } finally {
    db.close()
  }
}

/** A fake host: each call plays the next script, feeding stdout lines to onLine like the real spawner. */
function fakeHost(scripts: Script[]): HostRunner & { calls: Call[] } {
  const calls: Call[] = []
  const runner = (async (argv, options) => {
    calls.push({ argv, options })
    const script = scripts[calls.length - 1] ?? {}
    if (script.throws) throw new Error(script.throws)
    let stopped = false
    let stdout = ''
    for (const line of (script.stdout ?? '').split('\n')) {
      stdout += `${line}\n`
      if (options.onLine?.(line) === 'stop') {
        stopped = true
        break
      }
    }
    if (!stopped && script.record) recordInOpenSort(options.env.JOBDUCK_HOME, script.record)
    else if (!stopped) recordReportedThreads(options.env.JOBDUCK_HOME, stdout, script.recorded)
    const stderr = script.stderr ?? ''
    return { exitCode: script.exitCode === undefined ? 0 : script.exitCode, timedOut: script.timedOut ?? false, stopped, output: stdout + stderr, stdout, stderr }
  }) as HostRunner & { calls: Call[] }
  runner.calls = calls
  return runner
}

const PARENT_ENV = { PATH: '/usr/bin', [CLAUDE_OAUTH_TOKEN_VAR]: 'setup-token-value', HOME: '/h' }

async function sortMail(host: string, runHost: HostRunner, extra: { timeoutMs?: number; signal?: AbortSignal } = {}) {
  const logged: string[] = []
  const result = await runSortMail({
    home: box.home, workspace: box.workspace, source: 'dashboard', host, runHost, env: PARENT_ENV,
    log: (line) => logged.push(line), ...extra,
  })
  return { result, logged }
}

const finished = (result: Awaited<ReturnType<typeof runSortMail>>): SortMailRun => {
  if ('inFlight' in result) throw new Error('expected a finished sort')
  return result
}

function expectNoAgentText(run: SortMailRun, logged: string[]) {
  const seen = JSON.stringify(run) + logged.join('\n')
  for (const fragment of ['Acme', 'jane@example.com', 'Subject', '"tool_input"', 'secret-body']) expect(seen).not.toContain(fragment)
}

describe('claude precheck', () => {
  test('Gmail needs-auth records no_mail_tool with Job Duck\'s detail and never starts the main run', async () => {
    const host = fakeHost([{ stdout: [initLine('needs-auth'), resultLine('should not be read')].join('\n') }])
    const { result, logged } = await sortMail('claude', host)
    const run = finished(result)
    expect(host.calls).toHaveLength(1)
    expect(host.calls[0]!.options.timeoutMs).toBe(MAIL_PRECHECK_TIMEOUT_MS)
    expect(run.sort).toMatchObject({ outcome: 'no_mail_tool', detail: 'claude.ai Gmail: needs-auth', error: null, source: 'dashboard', host: 'claude' })
    expect(run.sort.finished_at).not.toBeNull()
    expect(run.connectGuide?.url).toContain('code.claude.com')
    expectNoAgentText(run, logged)
  })

  test('Gmail connected runs the main command with exactly the Gmail sorting tools and no setup token, and records sorted', async () => {
    const host = fakeHost([
      { stdout: [initLine('connected'), 'never read'].join('\n') },
      { stdout: [initLine('connected'), resultLine(SORTED)].join('\n') },
    ])
    const { result, logged } = await sortMail('claude', host)
    const run = finished(result)
    expect(host.calls).toHaveLength(2)
    const [precheck, main] = host.calls
    const argv = main!.argv
    expect(argv[argv.indexOf(CLAUDE_FLAGS.allowedTools) + 1]).toBe([...ALLOWED, ...claudeMailJobDuckTools(), ...CLAUDE_SUBAGENT_TOOLS, 'ToolSearch'].join(','))
    expect(argv[argv.indexOf(CLAUDE_FLAGS.disallowedTools) + 1])
      .toBe([gmail('send_message'), gmail('trash_thread'), ...CLAUDE_MAIL_DENIED_BUILTINS].join(','))
    expect(main!.options.stdin).toContain('jobduck-sort-mail')
    expect(main!.options.stdin).toContain(`This run's sort_id is ${run.sort.id}`)
    expect(main!.options.stdin).toContain('Read every thread body with the get_thread tool in PLAIN_TEXT before classifying it')
    expect(main!.options.timeoutMs).toBe(SORT_MAIL_TIMEOUT_MS)
    for (const call of [precheck!, main!]) {
      expect(call.options.env[CLAUDE_OAUTH_TOKEN_VAR]).toBeUndefined()
      expect(call.options.env.JOBDUCK_HOME).toBe(box.home)
      expect(call.options.env.PATH).toBe('/usr/bin')
      expect(call.options.cwd).toBe(box.workspace)
      expect(call.options.logPath).toBeUndefined()
    }
    expect(run.sort).toMatchObject({ outcome: 'sorted', applications: 3, rejections: 1, untouched: 12, detail: null, error: null })
    expect(run.signInWarning).toBeNull()
    expectNoAgentText(run, logged)
  })

  test('the precheck stops at the init line', async () => {
    const host = fakeHost([{ stdout: [initLine('needs-auth'), 'after'].join('\n') }])
    await sortMail('claude', host)
    expect(host.calls[0]!.options.onLine?.(initLine('connected'))).toBe('stop')
    expect(host.calls[0]!.options.onLine?.('{"type":"assistant"}')).toBeUndefined()
  })

  test('no init and a signed-out message records signed_out; no init otherwise records failed', async () => {
    const signedOut = finished((await sortMail('claude', fakeHost([{ stderr: 'Not logged in · Please run /login', exitCode: 1 }]))).result)
    expect(signedOut.sort).toMatchObject({ outcome: 'signed_out', detail: null, error: null })
    expect(signedOut.signInFix).toBe(CLAUDE_SIGN_IN_FIX)
    const errorResult = JSON.stringify({ type: 'result', is_error: true, result: 'Not logged in · Please run /login' })
    const fromResult = finished((await sortMail('claude', fakeHost([{ stdout: errorResult, exitCode: 1 }]))).result)
    expect(fromResult.sort).toMatchObject({ outcome: 'signed_out', detail: null, error: null })
    const silent = finished((await sortMail('claude', fakeHost([{ stdout: 'something else', exitCode: 1 }]))).result)
    expect(silent.sort).toMatchObject({ outcome: 'failed', error: NO_INIT_ERROR })
  })
})

describe('main run', () => {
  const connected = { stdout: initLine('connected') }

  test('a sorted run whose recorded threads match the reported counts stays sorted', async () => {
    const run = finished((await sortMail('claude', fakeHost([connected, { stdout: resultLine(SORTED) }]))).result)
    expect(run.sort).toMatchObject({ outcome: 'sorted', applications: 3, rejections: 1, untouched: 12, error: null })
  })

  test('a sorted run that recorded fewer threads than it counted fails with both sets of numbers', async () => {
    const host = fakeHost([connected, { stdout: resultLine(SORTED), recorded: sortCounts({ applications: 2, rejections: 1, untouched: 5 }) }])
    const run = finished((await sortMail('claude', host)).result)
    expect(run.sort).toMatchObject({
      outcome: 'failed', applications: null,
      error: 'the agent reported 3 applications, 1 rejections, 0 interviews, 0 assessments, 0 offers, 0 recruiters, 12 untouched '
        + 'but recorded 2 applications, 1 rejections, 0 interviews, 0 assessments, 0 offers, 0 recruiters, 5 untouched',
    })
    expect(describeMailSort(run.sort)).toContain('but recorded 2 applications, 1 rejections')
  })

  test('a thread recorded twice in one sort does not fail the run and the stored counts are the ledger\'s', async () => {
    const reported = `${EMAIL_TEXT}\n${RESULT_MARKER} {"applications":0,"rejections":1,"untouched":0}`
    const record = (db: ReturnType<typeof migratedDb>, sortId: number) => {
      recordMailThreads(db, sortId, [{ thread_id: 'a', latest_message_id: 'm1', result: 'untouched', reason: 'not_job_mail', body_read: true }])
      recordMailThreads(db, sortId, [
        { thread_id: 'a', latest_message_id: 'm1', result: 'rejections', reason: null, body_read: true },
        { thread_id: 'b', latest_message_id: 'm2', result: 'untouched', reason: 'not_job_mail', body_read: true },
      ])
    }
    const run = finished((await sortMail('claude', fakeHost([connected, { stdout: resultLine(reported), record }]))).result)
    expect(run.sort).toMatchObject({ outcome: 'sorted', applications: 0, rejections: 1, untouched: 1, error: null })
  })

  for (const [reason, bodyRead] of [['not_certain', true], ['body_not_read', false]] as const) {
    test(`a kept thread's newer message left untouched with ${reason} counts as untouched and stays on Needs You`, async () => {
      const db = migratedDb(box.home)
      recordMailThreads(db, null, [{ thread_id: 't', latest_message_id: 'm1', result: 'interviews', body_read: true }],
        new Date('2026-12-01T00:00:00Z'))
      db.close()
      const reported = `${EMAIL_TEXT}\n${RESULT_MARKER} {"applications":0,"rejections":0,"untouched":1}`
      const record = (store: ReturnType<typeof migratedDb>, sortId: number) => {
        recordMailThreads(store, sortId, [{ thread_id: 't', latest_message_id: 'm2', result: 'untouched', reason, body_read: bodyRead }])
      }
      const run = finished((await sortMail('claude', fakeHost([connected, { stdout: resultLine(reported), record }]))).result)
      expect(run.sort).toMatchObject({ outcome: 'sorted', applications: 0, rejections: 0, interviews: 0, untouched: 1, error: null })
      const after = migratedDb(box.home)
      expect(countThreadsForSort(after, run.sort.id)).toEqual(sortCounts({ untouched: 1 }))
      expect(listNeedsYou(after).map((thread) => [thread.thread_id, thread.kind])).toEqual([['t', 'interviews']])
      after.close()
    })
  }

  test('a sort after a complete sorted run stores its window and searches only mail after it; the first searches the whole Inbox', async () => {
    const first = fakeHost([connected, { stdout: resultLine(SORTED) }])
    const firstRun = finished((await sortMail('claude', first)).result)
    expect(firstRun.sort.searched_after).toBeNull()
    expect(first.calls[1]!.options.stdin).toContain('Search the whole Inbox')

    const second = fakeHost([connected, { stdout: resultLine(`${RESULT_MARKER} {"applications":0,"rejections":0,"untouched":0}`) }])
    const secondRun = finished((await sortMail('claude', second)).result)
    const window = new Date(Date.parse(firstRun.sort.started_at) - MAIL_SORT_WINDOW_OVERLAP_MS).toISOString()
    expect(secondRun.sort.searched_after).toBe(window)
    expect(second.calls[1]!.options.stdin).toContain(`after:${gmailAfter(window)}`)
    expect(second.calls[1]!.options.stdin).not.toContain('Search the whole Inbox')
  })

  test('the first sort after migrating a store with a pre-034 sorted run searches the whole Inbox', async () => {
    const old = openDb(dbPath(box.home))
    migrate(old, loadMigrations().filter((m) => m.version <= 33))
    old.prepare(`INSERT INTO mail_sorts (started_at, finished_at, source, host, outcome, applications, rejections, untouched)
      VALUES ('2026-01-01T00:00:00.000Z', '2026-01-01T00:01:00.000Z', 'schedule', 'claude', 'sorted', 1, 0, 3)`).run()
    old.close()

    const host = fakeHost([connected, { stdout: resultLine(SORTED) }])
    const run = finished((await sortMail('claude', host)).result)
    expect(run.sort.searched_after).toBeNull()
    expect(host.calls[1]!.options.stdin).toContain('Search the whole Inbox')
  })

  test('threads recorded for another sort do not count toward this one', async () => {
    const db = migratedDb(box.home)
    const earlier = startMailSort(db, { source: 'dashboard', host: 'claude', now: new Date('2026-01-01T00:00:00Z') })
    if (!('started' in earlier)) throw new Error('expected a started sort')
    recordReportedThreads(box.home, resultLine(SORTED))
    expect(countThreadsForSort(db, earlier.started.id)).toEqual(sortCounts({ applications: 3, rejections: 1, untouched: 12 }))
    finishMailSort(db, earlier.started.id, { finishedAt: '2026-01-01T00:01:00Z', outcome: { outcome: 'sorted', ...sortCounts(sortCounts({ applications: 3, rejections: 1, untouched: 12 })) } })
    db.close()
    const host = fakeHost([connected, { stdout: resultLine(SORTED), recorded: sortCounts({ applications: 0, rejections: 0, untouched: 0 }) }])
    const run = finished((await sortMail('claude', host)).result)
    expect(run.sort.outcome).toBe('failed')
    expect(run.sort.error).toContain('but recorded 0 applications, 0 rejections, 0 interviews, 0 assessments, 0 offers, 0 recruiters, 0 untouched')
  })

  test('a signed-out main run records signed_out', async () => {
    const { result } = await sortMail('claude', fakeHost([connected, { stderr: 'Invalid API key · Please run /login', exitCode: 1 }]))
    expect(finished(result).sort).toMatchObject({ outcome: 'signed_out', detail: null })
  })

  test('a signed-out main run reported as an is_error result event records signed_out', async () => {
    const errorResult = JSON.stringify({ type: 'result', is_error: true, result: 'Invalid API key · Please run /login' })
    const { result } = await sortMail('claude', fakeHost([connected, { stdout: errorResult, exitCode: 1 }]))
    expect(finished(result).sort).toMatchObject({ outcome: 'signed_out', detail: null })
  })

  test('a sort whose mail text says not logged in is recorded sorted with its counts and no sign-in warning', async () => {
    const mail = JSON.stringify({
      type: 'user', message: { content: [{ type: 'tool_result', content: 'Subject: Not logged in · Please run /login to finish your application' }] },
    })
    const run = finished((await sortMail('claude', fakeHost([connected, { stdout: [mail, resultLine(SORTED)].join('\n') }]))).result)
    expect(run.sort).toMatchObject({ outcome: 'sorted', applications: 3, rejections: 1, untouched: 12, error: null })
    expect(run.signInWarning).toBeNull()
  })

  test('a sort whose mail text holds an expiry line gets no sign-in warning', async () => {
    const mail = JSON.stringify({
      type: 'user',
      message: { content: [{ type: 'tool_result', content: 'Your sign-in expires on 2026-12-24. Run claude auth login or claude setup-token to renew.' }] },
    })
    const run = finished((await sortMail('claude', fakeHost([connected, { stdout: [mail, resultLine(SORTED)].join('\n') }]))).result)
    expect(run.sort.outcome).toBe('sorted')
    expect(run.signInWarning).toBeNull()
  })

  test('an expiring sign-in still records the outcome and returns the fix as a warning', async () => {
    const host = fakeHost([connected, {
      stdout: resultLine(SORTED),
      stderr: 'Your sign-in expires on 2026-12-24. Run claude auth login or claude setup-token to renew.',
    }])
    const run = finished((await sortMail('claude', host)).result)
    expect(run.sort.outcome).toBe('sorted')
    expect(run.signInWarning).toBe(CLAUDE_SIGN_IN_FIX)
  })

  test('a timeout, a non-zero exit and a spawn error record failed with Job Duck\'s reason', async () => {
    const timedOut = finished((await sortMail('claude', fakeHost([connected, { stdout: resultLine(SORTED), timedOut: true, exitCode: null }]),
      { timeoutMs: 15 * 60 * 1000 })).result)
    expect(timedOut.sort).toMatchObject({
      outcome: 'failed', applications: null,
      error: 'the sort-mail run timed out after 15 min and was stopped; it recorded 16 threads, and the next sort continues from there',
    })
    const exited = finished((await sortMail('claude', fakeHost([connected, { stdout: resultLine(SORTED), exitCode: 3 }]))).result)
    expect(exited.sort).toMatchObject({ outcome: 'failed', error: 'the sort-mail run exited with code 3' })
    const missing = finished((await sortMail('claude', fakeHost([{ throws: 'claude is not on PATH' }]))).result)
    expect(missing.sort).toMatchObject({ outcome: 'failed', error: 'could not start claude: claude is not on PATH' })
  })

  test('a timed-out run names how many threads it recorded for this sort before it was stopped', async () => {
    const host = fakeHost([connected, { stdout: 'partial work', timedOut: true, exitCode: null, recorded: sortCounts({ applications: 5, rejections: 2, untouched: 113 }) }])
    const run = finished((await sortMail('claude', host)).result)
    expect(run.sort).toMatchObject({ outcome: 'failed', applications: null, error: sortTimedOutError(SORT_MAIL_TIMEOUT_MS, 120) })
    expect(run.sort.error).toBe('the sort-mail run timed out after 27 min and was stopped; it recorded 120 threads, and the next sort continues from there')
    expect(sortTimedOutError(SORT_MAIL_TIMEOUT_MS, 1)).toContain('it recorded 1 thread,')
    const none = finished((await sortMail('claude', fakeHost([connected, { stdout: 'nothing', timedOut: true, exitCode: null }]))).result)
    expect(none.sort.error).toContain('it recorded 0 threads')
  })

  test('a result line saying more mail is left records the sort with MORE_MAIL_LEFT, and the summary says to sort again', async () => {
    const more = `${RESULT_MARKER} {"applications":4,"rejections":1,"untouched":245,"more":true}`
    const run = finished((await sortMail('claude', fakeHost([connected, { stdout: resultLine(more) }]))).result)
    expect(run.sort).toMatchObject({ outcome: 'sorted', applications: 4, rejections: 1, untouched: 245, detail: MORE_MAIL_LEFT, error: null })
    expect(describeMailSort(run.sort)).toBe('sorted 4 applications, 1 rejection, 245 untouched. More mail left: sort again to continue')
  })

  test('output far past the kept tail still yields the result line and its counts', async () => {
    const partial = JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'x'.repeat(400) } } })
    const lines = Math.ceil((2 * BYTES_PER_MIB) / (partial.length + 1))
    const final = resultLine(SORTED)
    const code = `const line = ${JSON.stringify(partial)}; const out = []; for (let i = 0; i < ${lines}; i++) out.push(line); `
      + `out.push(${JSON.stringify(final)}); await Bun.write(Bun.stdout, out.join("\\n") + "\\n")`
    let mainStdoutBytes = 0
    const runHost: HostRunner = async (argv, options) => {
      if (options.onLine) return fakeHost([connected])(argv, options)
      const result = await spawnHost([process.execPath, '-e', code], options)
      mainStdoutBytes = result.stdout.length
      recordReportedThreads(options.env.JOBDUCK_HOME, result.stdout)
      return result
    }
    const run = finished((await sortMail('claude', runHost)).result)
    expect(lines * partial.length).toBeGreaterThan(BYTES_PER_MIB)
    expect(mainStdoutBytes).toBeLessThanOrEqual(HOST_OUTPUT_TAIL_BYTES)
    expect(run.sort).toMatchObject({ outcome: 'sorted', applications: 3, rejections: 1, untouched: 12, error: null })
  })

  test('no result line records failed; the agent\'s no-mail-tool sentence records no_mail_tool with no detail', async () => {
    const none = finished((await sortMail('claude', fakeHost([connected, { stdout: resultLine(EMAIL_TEXT) }]))).result)
    expect(none.sort).toMatchObject({ outcome: 'failed', error: NO_RESULT_LINE_ERROR })
    const sentence = "This host has no mail tool, so I can't sort your mail"
    const noTool = finished((await sortMail('codex', fakeHost([{ stdout: `${EMAIL_TEXT}\n${sentence}` }]))).result)
    expect(noTool.sort).toMatchObject({ outcome: 'no_mail_tool', detail: null })
  })

  test('denied tools are logged by name only, never their inputs', async () => {
    const denial = { tool_name: gmail('trash_thread'), tool_use_id: 't1', tool_input: { thread_id: 'secret-body' } }
    const { result, logged } = await sortMail('claude', fakeHost([connected, { stdout: resultLine(SORTED, [denial]) }]))
    const run = finished(result)
    expect(logged).toContain(`sort-mail: the host denied the tool ${gmail('trash_thread')}`)
    expectNoAgentText(run, logged)
  })

  test('a host with no precheck runs one command with the prompt and the system note', async () => {
    const host = fakeHost([{ stdout: SORTED }])
    const run = finished((await sortMail('gemini', host)).result)
    expect(host.calls).toHaveLength(1)
    expect(host.calls[0]!.argv.slice(0, 2)).toEqual(['gemini', '-p'])
    expect(host.calls[0]!.argv[2]).toContain(RESULT_MARKER)
    expect(run.sort).toMatchObject({ outcome: 'sorted', applications: 3, host: 'gemini' })
    expectNoAgentText(run, [])
  })
})

test('a sort in flight is returned without spawning', async () => {
  const db = migratedDb(box.home)
  const running = startMailSort(db, { source: 'schedule', host: 'claude', now: new Date() })
  db.close()
  const host = fakeHost([])
  const { result } = await sortMail('claude', host)
  expect(host.calls).toHaveLength(0)
  expect('inFlight' in result && result.inFlight.id).toBe('started' in running ? running.started.id : -1)
})

test('a host with no sort-mail plan records failed naming the host', async () => {
  const original = HOST_DIRECTORY.mailSort
  HOST_DIRECTORY.mailSort = () => null
  try {
    const host = fakeHost([])
    const run = finished((await sortMail('claude', host)).result)
    expect(host.calls).toHaveLength(0)
    expect(run.sort).toMatchObject({ outcome: 'failed', error: cannotSortMailError('claude') })
    expect(run.connectGuide).toBeNull()
  } finally {
    HOST_DIRECTORY.mailSort = original
  }
})

describe('track module off', () => {
  const sortFor = async (source: MailSortSource, host: HostRunner) => finished(await runSortMail({
    home: box.home, workspace: box.workspace, source, host: 'claude', runHost: host, env: PARENT_ENV,
  }))

  for (const source of ['dashboard', 'schedule'] as const) {
    test(`a ${source} sort spawns no host and records failed with the track-module-off error`, async () => {
      setTrack(false)
      const host = fakeHost([{ stdout: [initLine('connected'), resultLine(SORTED)].join('\n') }])
      const run = await sortFor(source, host)
      expect(host.calls).toHaveLength(0)
      expect(run.sort).toMatchObject({ outcome: 'failed', error: TRACK_MODULE_OFF_ERROR, detail: null, source, host: 'claude' })
      expect(run.sort.finished_at).not.toBeNull()
      expect(run).toMatchObject({ connectGuide: null, signInFix: null, signInWarning: null })
    })
  }

  test('a settings.toml that is not TOML reads as track off and does not throw', async () => {
    writeFileSync(settingsPath(box.home), '[modules\ntrack = true')
    const host = fakeHost([])
    const run = await sortFor('dashboard', host)
    expect(host.calls).toHaveLength(0)
    expect(run.sort).toMatchObject({ outcome: 'failed', error: TRACK_MODULE_OFF_ERROR })
  })
})

describe('no Applications mail account', () => {
  for (const source of ['dashboard', 'schedule'] as const) {
    test(`a ${source} sort is refused before any row is recorded or host spawned`, async () => {
      setTrack(true, '')
      const host = fakeHost([{ stdout: [initLine('connected'), resultLine(SORTED)].join('\n') }])
      await expect(runSortMail({ home: box.home, workspace: box.workspace, source, host: 'claude', runHost: host, env: PARENT_ENV }))
        .rejects.toThrow(MAIL_ACCOUNT_NOT_SET_ERROR)
      expect(host.calls).toHaveLength(0)
      const db = migratedDb(box.home)
      try {
        expect(db.prepare('SELECT COUNT(*) AS n FROM mail_sorts').get()).toEqual({ n: 0 })
      } finally {
        db.close()
      }
    })
  }

  test('the refusal names where to set the account', () => {
    expect(MAIL_ACCOUNT_NOT_SET_ERROR).toContain('Settings, Applications, Mail Account')
  })
})

describe('a run the host denied a Job Duck tool', () => {
  const NOTHING = sortCounts({ applications: 0, rejections: 0, untouched: 0 })
  const WRONG_ACCOUNT = `${EMAIL_TEXT}\n${WRONG_ACCOUNT_SENTENCE}`
  const denial = (tool_name: string) => ({ tool_name, tool_use_id: 't1', tool_input: { observed: 'secret-body' } })
  const sortDenied = async (text: string, denied: string[], script: Script = {}) => {
    const { result, logged } = await sortMail('claude', fakeHost([
      { stdout: initLine('connected') },
      { stdout: resultLine(text, denied.map(denial)), recorded: NOTHING, ...script },
    ]))
    const run = finished(result)
    expectNoAgentText(run, logged)
    return { sort: run.sort, logged }
  }

  test('a wrong_account answer after a denied check_account is recorded failed, naming the tool', async () => {
    const { sort, logged } = await sortDenied(WRONG_ACCOUNT, ['mcp__jobduck-local__check_account', 'mcp__jobduck-local__check_account'])
    expect(sort).toMatchObject({ outcome: 'failed', detail: null, error: 'the host denied the Job Duck tool check_account' })
    expect(logged).toContain('sort-mail: the host denied the tool mcp__jobduck-local__check_account')
  })

  test('an answer with no result line, or counts the ledger does not hold, names every denied tool', async () => {
    const denied = ['mcp__jobduck__check_mail_threads', 'mcp__jobduck__record_mail_threads']
    const error = 'the host denied the Job Duck tools check_mail_threads, record_mail_threads'
    expect((await sortDenied(EMAIL_TEXT, denied)).sort).toMatchObject({ outcome: 'failed', error })
    expect((await sortDenied(SORTED, denied)).sort).toMatchObject({ outcome: 'failed', error })
  })

  test('a run that exits non-zero keeps its exit code and names the denied tool', async () => {
    const { sort } = await sortDenied(WRONG_ACCOUNT, ['mcp__jobduck__check_account'], { exitCode: 1 })
    expect(sort).toMatchObject({
      outcome: 'failed', error: `the sort-mail run exited with code 1; ${deniedJobDuckToolsError(['check_account'])}`,
    })
  })

  test('a sorted run stays sorted', async () => {
    const { sort } = await sortDenied(SORTED, ['mcp__jobduck__find_application'], { recorded: undefined })
    expect(sort).toMatchObject({ outcome: 'sorted', applications: 3, error: null })
  })

  test('a denied mail or built-in tool alone leaves wrong_account', async () => {
    const { sort } = await sortDenied(WRONG_ACCOUNT, [gmail('trash_thread'), 'Bash'])
    expect(sort).toMatchObject({ outcome: 'wrong_account', error: null })
  })
})

describe('a run on the wrong mail account', () => {
  test('the wrong-account sentence records wrong_account with nothing moved and no agent text', async () => {
    const host = fakeHost([
      { stdout: initLine('connected') },
      { stdout: resultLine(`${EMAIL_TEXT}\n${WRONG_ACCOUNT_SENTENCE}`), recorded: sortCounts({ applications: 0, rejections: 0, untouched: 0 }) },
    ])
    const run = finished(await runSortMail({
      home: box.home, workspace: box.workspace, source: 'dashboard', host: 'claude', runHost: host, env: PARENT_ENV,
    }))
    expect(run.sort).toMatchObject({ outcome: 'wrong_account', applications: null, rejections: null, untouched: null, detail: null, error: null })
    expect(JSON.stringify(run.sort)).not.toContain('Acme')
    expect(describeMailSort(run.sort)).toBe('wrong_account')
  })
})

describe('stopping a sort', () => {
  test('an already-aborted signal starts no host and records the stop', async () => {
    const host = fakeHost([{ stdout: initLine('connected') }, { stdout: resultLine(SORTED) }])
    const run = finished((await sortMail('claude', host, { signal: AbortSignal.abort() })).result)
    expect(host.calls).toHaveLength(0)
    expect(run.sort).toMatchObject({ outcome: 'failed', error: SORT_MAIL_STOPPED_ERROR, detail: null })
    expect(run.sort.finished_at).not.toBeNull()
  })

  test('aborting during the sort stops waiting for a host that never ends and records the stop', async () => {
    const connected = fakeHost([{ stdout: initLine('connected') }])
    const signals: (AbortSignal | undefined)[] = []
    const controller = new AbortController()
    const runHost: HostRunner = (argv, options) => {
      signals.push(options.signal)
      if (signals.length === 1) return connected(argv, options)
      controller.abort()
      return new Promise(() => undefined)
    }
    const run = finished((await sortMail('claude', runHost, { signal: controller.signal })).result)
    expect(signals).toEqual([controller.signal, controller.signal])
    expect(run.sort).toMatchObject({ outcome: 'failed', error: SORT_MAIL_STOPPED_ERROR })
  })

  test('a host result marked aborted records the stop', async () => {
    const runHost: HostRunner = async () => ({ exitCode: null, timedOut: false, aborted: true, output: '', stdout: '' })
    const run = finished((await sortMail('gemini', runHost, { signal: new AbortController().signal })).result)
    expect(run.sort).toMatchObject({ outcome: 'failed', error: SORT_MAIL_STOPPED_ERROR })
  })

  test('the stopped error says the dashboard closed', () => {
    expect(SORT_MAIL_STOPPED_ERROR).toBe('the sort-mail run was stopped because the dashboard closed')
  })
})

test('the track-module-off error names where to turn it on', () => {
  expect(TRACK_MODULE_OFF_ERROR).toBe('the track module is off: turn it on in Settings, General, Modules')
})

describe('the sort-mail time budget', () => {
  test('the timeout is derived from the measured time per thread, the safety factor, the thread cap and the setup', () => {
    expect(MEASURED_SECONDS_PER_THREAD).toBe(1.5)
    const perThreadSeconds = MEASURED_SECONDS_PER_THREAD * PER_THREAD_SAFETY_FACTOR
    expect(SORT_MAIL_TIMEOUT_MS).toBe((SORT_MAIL_SETUP_SECONDS + MAX_THREADS_PER_SORT * perThreadSeconds) * MS_PER_SECOND)
    expect(SORT_MAIL_TIMEOUT_MS).toBeGreaterThan(MAX_THREADS_PER_SORT * MEASURED_SECONDS_PER_THREAD * MS_PER_SECOND)
  })

  test('the scheduled run\'s default timeout holds the whole sort on top of the find and apply sessions', () => {
    expect(DEFAULT_TIMEOUT_MS - SORT_MAIL_TIMEOUT_MS).toBeGreaterThanOrEqual(30 * MS_PER_MINUTE)
  })
})

test('describeMailSort reads only the row', () => {
  const row = (patch: Partial<MailSort>): MailSort => ({
    id: 1, started_at: '2026-12-10T08:00:00.000Z', finished_at: '2026-12-10T08:05:00.000Z', source: 'schedule', host: 'claude',
    outcome: 'sorted', applications: 3, rejections: 1, untouched: 12, interviews: null, assessments: null, offers: null, recruiters: null,
    detail: null, error: null, searched_after: null, window_recorded: 1, ...patch,
  })
  expect(describeMailSort(row({}))).toBe('sorted 3 applications, 1 rejection, 12 untouched')
  expect(describeMailSort(row({ interviews: 1, offers: 1, recruiters: 0 })))
    .toBe('sorted 3 applications, 1 rejection, 2 kept in the Inbox for you, 12 untouched')
  expect(describeMailSort(row({ outcome: 'no_mail_tool', detail: 'claude.ai Gmail: needs-auth' }))).toBe('no_mail_tool: claude.ai Gmail: needs-auth')
  expect(describeMailSort(row({ outcome: 'failed', error: 'boom' }))).toBe('failed: boom')
  expect(describeMailSort(row({ outcome: 'signed_out' }))).toBe('signed_out')
  expect(describeMailSort(row({ finished_at: null, outcome: null }))).toBe('still running')
})

describe('spawnHost', () => {
  const script = (code: string) => [process.execPath, '-e', code]
  const base = () => ({ cwd: box.workspace, env: { ...process.env }, timeoutMs: 30_000 })

  test('captures stdout and stderr, appends both to the log, and passes stdin', async () => {
    const logPath = join(box.root, 'logs', 'run.log')
    const result = await spawnHost(script(
      'const input = await Bun.stdin.text(); console.log("out:" + input); console.error("err-line")',
    ), { ...base(), logPath, stdin: 'hello' })
    expect(result).toMatchObject({ exitCode: 0, timedOut: false, stopped: false })
    expect(result.stdout).toBe('out:hello\n')
    expect(result.output).toContain('out:hello')
    expect(result.output).toContain('err-line')
    const log = readFileSync(logPath, 'utf8')
    expect(log).toContain('out:hello')
    expect(log).toContain('err-line')
  })

  test('onLine returning stop kills the process and marks the result stopped', async () => {
    const lines: string[] = []
    const result = await spawnHost(script('console.log("first"); console.log("init"); await Bun.sleep(20000); console.log("late")'), {
      ...base(),
      onLine: (line) => {
        lines.push(line)
        return line === 'init' ? 'stop' : undefined
      },
    })
    expect(result.stopped).toBe(true)
    expect(result.timedOut).toBe(false)
    expect(lines).toEqual(['first', 'init'])
    expect(result.stdout).not.toContain('late')
  })

  test('aborting the signal kills the process like the timeout and marks the result aborted', async () => {
    const controller = new AbortController()
    const started = Date.now()
    const result = await spawnHost(script('console.log("ready"); await Bun.sleep(20000); console.log("late")'), {
      ...base(),
      signal: controller.signal,
      onLine: (line) => {
        if (line === 'ready') controller.abort()
      },
    })
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(result).toMatchObject({ aborted: true, timedOut: false, stopped: false, exitCode: null })
    expect(result.stdout).not.toContain('late')
  })

  test('an already-aborted signal kills the process at once', async () => {
    const started = Date.now()
    const result = await spawnHost(script('await Bun.sleep(20000); console.log("late")'), { ...base(), signal: AbortSignal.abort() })
    expect(Date.now() - started).toBeLessThan(10_000)
    expect(result).toMatchObject({ aborted: true, timedOut: false, exitCode: null })
    expect(result.stdout).toBe('')
  })

  test('without a signal the result is not aborted', async () => {
    expect((await spawnHost(script('console.log("x")'), base())).aborted).toBe(false)
  })

  test('without a log path nothing is written', async () => {
    const result = await spawnHost(script('console.log("x")'), base())
    expect(result.stdout).toBe('x\n')
    expect(existsSync(join(box.root, 'logs'))).toBe(false)
  })
})
