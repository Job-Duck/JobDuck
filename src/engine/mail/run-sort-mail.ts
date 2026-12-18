import { type HostRunOptions, type HostRunResult, type HostRunner, hostRunTrace } from '../schedule/system'
import { type HostRunTrace, type MailInit, type MailSortPlan, hostDirectory } from '../common/host-directory'
import { settingsPath } from '../common/paths'
import { MS_PER_MINUTE } from '../common/time'
import { type MailSort, type MailSortResult, finishMailSort, startMailSort } from '../db/mail-sorts'
import { countThreadsForSort, KEPT_MAIL_KINDS } from '../db/mail-threads'
import { openMigratedStore } from '../db/migrate'
import { accountsStatus } from '../settings/accounts'
import { readStoredSettings } from '../settings/settings'
import {
  MAIL_SORT_COUNT_KEYS, type MailSortCounts, type MailSortSource, readSortMailOutcome, sortMailPrompt, sortMailSystemNote,
} from './sort-mail'
import { MAIL_PRECHECK_TIMEOUT_MS, SORT_MAIL_TIMEOUT_MS } from './sort-mail-budget'

export { MAIL_PRECHECK_TIMEOUT_MS, SORT_MAIL_TIMEOUT_MS }

export interface RunSortMailOptions {
  home: string
  workspace: string
  source: MailSortSource
  host: string
  runHost: HostRunner
  env?: Record<string, string | undefined>
  now?: () => Date
  timeoutMs?: number
  /** Receives Job Duck's own lines about the run, never the agent's text. */
  log?: (line: string) => void
  /** Aborting it kills the host and records the sort as stopped, without waiting for the host runner. */
  signal?: AbortSignal
}

export interface SortMailRun {
  sort: MailSort
  connectGuide: MailSortPlan['connectGuide'] | null
  signInFix: string | null
  /** The sign-in fix when the host warned that its sign-in ends soon, else null. */
  signInWarning: string | null
}

export type RunSortMailResult = { inFlight: MailSort } | SortMailRun

export const cannotSortMailError = (host: string) => `the host ${host} cannot run the sort-mail skill`
export const NO_INIT_ERROR = 'the mail precheck ended before the host reported its tools'
export const SORT_MAIL_STOPPED_ERROR = 'the sort-mail run was stopped because the dashboard closed'
export const TRACK_MODULE_OFF_ERROR = 'the track module is off: turn it on in Settings, General, Modules'

export const MAIL_ACCOUNT_NOT_SET_ERROR =
  'the Applications mail account is not set: set it in Settings, Applications, Mail Account, then sort mail'

/** A settings.toml that is not TOML reads as the defaults, where every module is off. */
function trackModuleOn(home: string): boolean {
  try {
    return readStoredSettings(settingsPath(home)).settings.modules.track
  } catch {
    return false
  }
}

/** Whether `[track] mail_account` holds an address; a settings.toml that is not TOML reads as the defaults, where it is blank. */
export function mailAccountSet(home: string): boolean {
  try {
    return accountsStatus(readStoredSettings(settingsPath(home)).settings).applications.mail.set
  } catch {
    return false
  }
}

/**
 * Why a sort is refused before anything is recorded or spawned: the track module is on but `[track] mail_account` is
 * blank. A track module that is off is not refused here: the run records it as failed with TRACK_MODULE_OFF_ERROR.
 */
export function sortMailRefusal(home: string): string | null {
  return trackModuleOn(home) && !mailAccountSet(home) ? MAIL_ACCOUNT_NOT_SET_ERROR : null
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function recordedThreads(home: string, sortId: number): number {
  const db = openMigratedStore(home)
  try {
    const counts = countThreadsForSort(db, sortId)
    return MAIL_SORT_COUNT_KEYS.reduce((total, key) => total + counts[key], 0)
  } finally {
    db.close()
  }
}

export function sortTimedOutError(timeoutMs: number, recorded: number): string {
  return `the sort-mail run timed out after ${Math.round(timeoutMs / MS_PER_MINUTE)} min and was stopped; `
    + `it recorded ${recorded} ${recorded === 1 ? 'thread' : 'threads'}, and the next sort continues from there`
}

function runFailure(result: HostRunResult, timeoutMs: number, recorded: () => number): string | null {
  if (result.timedOut) return sortTimedOutError(timeoutMs, recorded())
  if (result.exitCode === null) return 'the sort-mail run was killed by a signal'
  if (result.exitCode !== 0) return `the sort-mail run exited with code ${result.exitCode}`
  return null
}

export const deniedJobDuckToolsError = (tools: readonly string[]): string =>
  `the host denied the Job Duck ${tools.length === 1 ? 'tool' : 'tools'} ${tools.join(', ')}`

type Spawned = { result: HostRunResult } | { error: string } | { aborted: true }

/** Resolves null once the signal aborts, so a host runner that ignores the signal cannot hold the caller. */
async function untilDone<T>(run: Promise<T>, signal: AbortSignal): Promise<T | null> {
  let onAbort: () => void = () => undefined
  const aborted = new Promise<null>((resolve) => {
    onAbort = () => resolve(null)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  run.catch(() => undefined)
  try {
    return await Promise.race([run, aborted])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

async function spawn(runHost: HostRunner, argv: string[], options: HostRunOptions, signal?: AbortSignal): Promise<Spawned> {
  if (signal?.aborted) return { aborted: true }
  try {
    const result = signal ? await untilDone(runHost(argv, { ...options, signal }), signal) : await runHost(argv, options)
    return result === null || result.aborted ? { aborted: true } : { result }
  } catch (spawnError) {
    return { error: `could not start ${argv[0] ?? 'the host'}: ${message(spawnError)}` }
  }
}

interface Sorting {
  outcome: MailSortResult
  /** What each host run left, read here for sign-in problems only. */
  traces: HostRunTrace[]
}

const failed = (error: string, traces: HostRunTrace[]): Sorting => ({ outcome: { outcome: 'failed', error }, traces })

const listCounts = (counts: MailSortCounts) => MAIL_SORT_COUNT_KEYS.map((key) => `${counts[key]} ${key}`).join(', ')

export function countsMismatchError(reported: MailSortCounts, recorded: MailSortCounts): string {
  return `the agent reported ${listCounts(reported)} but recorded ${listCounts(recorded)}`
}

const totalOf = (counts: MailSortCounts) => MAIL_SORT_COUNT_KEYS.reduce((sum, key) => sum + counts[key], 0)

/**
 * A sorted result stands when the ledger holds at least as many distinct threads as the agent counted, and then the
 * ledger's counts replace the agent's: a thread recorded twice keeps one row with its latest verdict.
 */
function crossChecked(home: string, sortId: number, outcome: MailSortResult): MailSortResult {
  if (outcome.outcome !== 'sorted') return outcome
  const db = openMigratedStore(home)
  let recorded: MailSortCounts
  try {
    recorded = countThreadsForSort(db, sortId)
  } finally {
    db.close()
  }
  if (totalOf(recorded) < totalOf(outcome)) return { outcome: 'failed', error: countsMismatchError(outcome, recorded) }
  return { ...outcome, ...recorded }
}

/**
 * The precheck when the host has one, then the sort itself. No log path is passed to the host runner, so the host's
 * output, which may hold email content, never reaches the disk.
 */
async function sortWith(plan: MailSortPlan, options: RunSortMailOptions, timeoutMs: number, sort: MailSort): Promise<Sorting> {
  const sortId = sort.id
  const base = { cwd: options.workspace, env: plan.childEnv({ ...(options.env ?? process.env), JOBDUCK_HOME: options.home }) }
  const traces: HostRunTrace[] = []
  const signedOut = (trace: HostRunTrace) => plan.signInProblem(trace) === 'signed_out'
  const signedOutSorting = (): Sorting => ({ outcome: { outcome: 'signed_out', detail: null }, traces })
  let allowedTools: string[] | null = null
  let deniedTools: string[] | null = null

  if (plan.precheck) {
    const { precheck } = plan
    const seen: { init: MailInit | null } = { init: null }
    const checked = await spawn(options.runHost, precheck.argv(), {
      ...base,
      timeoutMs: Math.min(timeoutMs, MAIL_PRECHECK_TIMEOUT_MS),
      onLine: (line) => {
        seen.init = precheck.readInit(line)
        return seen.init ? 'stop' : undefined
      },
    }, options.signal)
    if ('aborted' in checked) return failed(SORT_MAIL_STOPPED_ERROR, traces)
    if ('error' in checked) return failed(checked.error, traces)
    const trace = hostRunTrace(checked.result)
    traces.push(trace)
    if (seen.init === null) return signedOut(trace) ? signedOutSorting() : failed(NO_INIT_ERROR, traces)
    const access = plan.mailAccess(seen.init)
    if (!access.ok) return { outcome: { outcome: 'no_mail_tool', detail: access.detail }, traces }
    allowedTools = access.allowedTools
    deniedTools = access.deniedTools
  }

  const command = plan.command({ prompt: sortMailPrompt(options.source, sortId, sort.searched_after), systemNote: sortMailSystemNote(), allowedTools, deniedTools })
  const ran = await spawn(options.runHost, command.argv, {
    ...base, timeoutMs, ...(command.stdin === undefined ? {} : { stdin: command.stdin }),
  }, options.signal)
  if ('aborted' in ran) return failed(SORT_MAIL_STOPPED_ERROR, traces)
  if ('error' in ran) return failed(ran.error, traces)
  const trace = hostRunTrace(ran.result)
  traces.push(trace)
  if (signedOut(trace)) return signedOutSorting()
  const failure = runFailure(ran.result, timeoutMs, () => recordedThreads(options.home, sortId))
  const { text, denials, deniedJobDuckTools } = plan.readOutput(ran.result.stdout)
  for (const tool of denials) options.log?.(`sort-mail: the host denied the tool ${tool}`)
  const denied = deniedJobDuckTools.length > 0 ? deniedJobDuckToolsError(deniedJobDuckTools) : null
  if (failure) return failed(denied ? `${failure}; ${denied}` : failure, traces)
  const outcome = crossChecked(options.home, sortId, readSortMailOutcome(text))
  return denied && outcome.outcome !== 'sorted' ? failed(denied, traces) : { outcome, traces }
}

/**
 * One sort-mail run on the host, recorded in mail_sorts and refused while another is in flight. Throws
 * the sortMailRefusal before recording or spawning anything. The host's
 * output is read for the result line and sign-in problems only; it is never stored, logged or returned.
 */
export async function runSortMail(options: RunSortMailOptions): Promise<RunSortMailResult> {
  const refused = sortMailRefusal(options.home)
  if (refused) throw new Error(refused)
  const now = options.now ?? (() => new Date())
  const timeoutMs = options.timeoutMs ?? SORT_MAIL_TIMEOUT_MS
  let db = openMigratedStore(options.home)
  let started: MailSort
  try {
    const start = startMailSort(db, { source: options.source, host: options.host, now: now() })
    if ('inFlight' in start) return start
    started = start.started
  } finally {
    db.close()
  }
  options.log?.(`mail sort #${started.id}: source ${options.source}, host ${options.host}`)

  const trackOn = trackModuleOn(options.home)
  const plan = trackOn ? hostDirectory().mailSort(options.host) : null
  const refusal = trackOn ? cannotSortMailError(options.host) : TRACK_MODULE_OFF_ERROR
  const sorting = plan ? await sortWith(plan, options, timeoutMs, started) : failed(refusal, [])
  const expiring = plan !== null && sorting.traces.some((trace) => plan.signInProblem(trace) === 'expiring')

  db = openMigratedStore(options.home)
  let sort: MailSort
  try {
    sort = finishMailSort(db, started.id, { finishedAt: now().toISOString(), outcome: sorting.outcome })
  } finally {
    db.close()
  }
  return {
    sort,
    connectGuide: plan?.connectGuide ?? null,
    signInFix: plan?.signInFix ?? null,
    signInWarning: expiring ? plan.signInFix : null,
  }
}

const counted = (count: number | null, one: string, many: string) => `${count ?? 0} ${count === 1 ? one : many}`

/** One line about a mail sort, from its row only: the outcome with its counts, or its detail or error. */
export function describeMailSort(sort: MailSort): string {
  if (sort.finished_at === null) return 'still running'
  if (sort.outcome === 'sorted') {
    const kept = KEPT_MAIL_KINDS.reduce((sum, kind) => sum + (sort[kind] ?? 0), 0)
    const counts = `sorted ${counted(sort.applications, 'application', 'applications')}, `
      + `${counted(sort.rejections, 'rejection', 'rejections')}, `
      + `${kept > 0 ? `${kept} kept in the Inbox for you, ` : ''}${sort.untouched ?? 0} untouched`
    return sort.detail ? `${counts}. ${sort.detail}` : counts
  }
  const why = sort.detail ?? sort.error
  return `${sort.outcome ?? 'unknown'}${why ? `: ${why}` : ''}`
}
