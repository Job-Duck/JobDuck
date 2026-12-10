import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Db } from '../db/client'
import { type ApplicationStatus, type ApplicationWithPosting, listApplicationsWithPostings } from '../db/applications'
import { openMigratedStore } from '../db/migrate'
import {
  type ScheduledRun, finishRun, lastSuccessfulRun, runCounts, startRun,
} from '../db/scheduled-runs'
import { readStoredPermissions } from '../permissions/permissions'
import { type HostRunTrace, hostDirectory } from '../common/host-directory'
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE, permissionsPath } from '../common/paths'
import { localDate, MS_PER_DAY, MS_PER_MINUTE } from '../common/time'
import { SORT_MAIL_TIMEOUT_MS, describeMailSort, runSortMail } from '../mail/run-sort-mail'
import { readSchedule } from './settings'
import { type HostRunner, hostRunTrace } from './system'

/** The find and apply sessions' share of a run, before the mail sort that follows them. */
const SESSIONS_BUDGET_MINUTES = 30
export const DEFAULT_TIMEOUT_MS = SESSIONS_BUDGET_MINUTES * MS_PER_MINUTE + SORT_MAIL_TIMEOUT_MS
export const DEFAULT_TIMEOUT_MINUTES = Math.ceil(DEFAULT_TIMEOUT_MS / MS_PER_MINUTE)
/** find's default `posted_within_days`, and the most a scheduled run looks back. */
export const MAX_WINDOW_DAYS = 7

/** Days since the last successful scheduled run, rounded up, at least 1 and at most MAX_WINDOW_DAYS. */
export function postedWithinDays(lastStartedAt: string | null, now: Date): number {
  if (lastStartedAt === null) return MAX_WINDOW_DAYS
  const days = Math.ceil((now.getTime() - new Date(lastStartedAt).getTime()) / MS_PER_DAY)
  return Math.min(MAX_WINDOW_DAYS, Math.max(1, Number.isFinite(days) ? days : MAX_WINDOW_DAYS))
}

export const PROMPT_PREFIX = 'Job Duck scheduled run'
export const UNATTENDED_NOTE = 'Nobody is watching this run: never wait for input or ask a question.'
/** The statuses an apply session works on: shortlisted by find, or stopped earlier for the user. */
export const OPEN_APPLICATION_STATUSES = ['saved', 'pending'] as const satisfies readonly ApplicationStatus[]
export const NO_OPEN_APPLICATIONS = 'no saved or pending applications; not starting an apply session'
export const OPEN_APPLICATIONS_UNREADABLE = 'could not read the open applications, so no apply session is shown'
/** How the apply skill's note on a posting it held (saved, not submitted) starts; see skills/jobduck-apply/SKILL.md, step 2. */
export const HELD_NOTE_MARKER = 'Not submitted:'

/**
 * The prompt of a scheduled run's find session, the first session in every mode. Its mode is always `find_only`, which
 * the prompt names so the find skill recognises the unattended run; apply mode's second session uses applyPrompt.
 */
export function schedulePrompt(mode: 'find_only', lastStartedAt: string | null, now: Date): string {
  const days = postedWithinDays(lastStartedAt, now)
  const since = lastStartedAt === null ? 'no earlier scheduled run' : `the last scheduled run started ${lastStartedAt}`
  return `${PROMPT_PREFIX}, mode: ${mode}. ${UNATTENDED_NOTE} Run the find skill for postings since the last scheduled run, `
    + `with posted_within_days: ${days} (${since}), and save the shortlist: record_application with status "saved" for `
    + 'each shortlisted posting that is not already tracked. Do not apply. End with the find skill\'s output.'
}

export type ApplyPromptRow = Pick<ApplicationWithPosting, 'id' | 'url' | 'company' | 'title'>

/**
 * The prompt of a scheduled run's apply session, started fresh after the find session: it names the open applications
 * to work on, and only those, so the session needs none of find's context.
 */
export function applyPrompt(rows: readonly ApplyPromptRow[]): string {
  const list = rows.map((row) => `#${row.id} ${row.url ?? `${row.company}, ${row.title} (no URL)`}`).join('; ')
  return `${PROMPT_PREFIX}, mode: apply. ${UNATTENDED_NOTE} Run the apply skill as a scheduled unattended run, following its `
    + `Unattended rules, on these tracked applications only (application id, then URL, or company and title when it has none): ${list}. `
    + 'Do not run the find skill and do not apply to anything else. End with the apply skill\'s report.'
}

/**
 * The open applications an apply session works on, newest first, at most `[apply] max_per_run` of them. Saved rows the
 * apply skill held are left out: they wait for the user, and passing them back would only re-hold them.
 */
export function openApplications(db: Db, home: string): ApplyPromptRow[] {
  const limit = readStoredPermissions(permissionsPath(home)).permissions.apply.max_per_run
  return listApplicationsWithPostings(db, {
    status: [...OPEN_APPLICATION_STATUSES],
    excludeNoted: { status: 'saved', noteContains: HELD_NOTE_MARKER },
    limit,
  })
    .map(({ id, url, company, title }) => ({ id, url, company, title }))
}

export const logPathFor = (home: string, date: Date) => join(home, 'logs', `schedule-${localDate(date)}.log`)

export interface ScheduleRunOptions {
  home: string
  workspace: string
  userHome?: string
  runHost: HostRunner
  timeoutMs?: number
  now?: () => Date
  env?: Record<string, string | undefined>
  out?: (line: string) => void
  err?: (line: string) => void
}

export type ScheduleRunOutcome =
  | { status: 'disabled'; exitCode: 0 }
  | { status: 'in_flight'; exitCode: 1; run: ScheduledRun }
  | { status: 'finished'; exitCode: number; run: ScheduledRun }

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

const timedOutAfter = (timeoutMs: number) => `timed out after ${Math.round(timeoutMs / MS_PER_MINUTE)} min`

function failure(result: { exitCode: number | null; timedOut: boolean }, timeoutMs: number): string | null {
  if (result.timedOut) return `${timedOutAfter(timeoutMs)} and was stopped`
  if (result.exitCode === null) return 'the agent host was killed by a signal'
  if (result.exitCode !== 0) return `the agent host exited with code ${result.exitCode}`
  return null
}

export const signedOutError = (fix: string) => `the agent host is signed out: ${fix}`
export const signInEndingWarning = (fix: string) => `the agent host's sign-in ends soon: ${fix}`
export const NO_TIME_FOR_MAIL_SORT = 'mail sort: skipped, no time left in the run'

/** The daily mail sort inside a scheduled run, as one line for the output and the log; it never fails the run. */
async function scheduledMailSort(
  options: ScheduleRunOptions, host: string, remainingMs: number, now: () => Date, log: (line: string) => void,
): Promise<string> {
  if (remainingMs <= 0) return NO_TIME_FOR_MAIL_SORT
  try {
    const result = await runSortMail({
      home: options.home, workspace: options.workspace, source: 'schedule', host, runHost: options.runHost,
      env: options.env, now, timeoutMs: Math.min(remainingMs, SORT_MAIL_TIMEOUT_MS), log,
    })
    if ('inFlight' in result) return `mail sort: skipped, sort #${result.inFlight.id} is still going`
    const warning = result.signInWarning ? `; ${signInEndingWarning(result.signInWarning)}` : ''
    return `mail sort #${result.sort.id}: ${describeMailSort(result.sort)}${warning}`
  } catch (sortError) {
    return `mail sort: could not run: ${message(sortError)}`
  }
}

/**
 * One scheduled run: record a scheduled_runs row (refusing while another run is in flight), start the configured host
 * headless in the workspace with the find prompt and a timeout and, in apply mode after a successful find, a fresh
 * apply session naming the open applications; then store the first failure (or the last exit code) and the database
 * changes of the whole run window. With `[schedule] sort_mail` on, a mail sort follows the sessions in whatever time is
 * left; its outcome never changes the run's. Output goes to `<home>/logs/schedule-<date>.log`.
 */
export async function scheduledRun(options: ScheduleRunOptions): Promise<ScheduleRunOutcome> {
  const now = options.now ?? (() => new Date())
  const out = options.out ?? (() => undefined)
  const err = options.err ?? (() => undefined)
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const settings = readSchedule(options.home, options.workspace, options.userHome)
  if (!settings.enabled) {
    out('Scheduled runs are off ([schedule] enabled = false); jobduck schedule install turns them on.')
    return { status: 'disabled', exitCode: 0 }
  }

  const startedAt = now()
  const logPath = logPathFor(options.home, startedAt)
  const log = (line: string) => {
    mkdirSync(join(options.home, 'logs'), { recursive: true, mode: PRIVATE_DIR_MODE })
    appendFileSync(logPath, `[${now().toISOString()}] ${line}\n`, { mode: PRIVATE_FILE_MODE })
  }

  let db = openMigratedStore(options.home)
  let run: ScheduledRun
  let lastStartedAt: string | null
  try {
    const started = startRun(db, { mode: settings.mode, host: settings.host, now: startedAt })
    if ('inFlight' in started) {
      const line = `Another scheduled run (#${started.inFlight.id}, started ${started.inFlight.started_at}) is still going; not starting a second one.`
      err(line)
      log(line)
      return { status: 'in_flight', exitCode: 1, run: started.inFlight }
    }
    run = started.started
    lastStartedAt = lastSuccessfulRun(db, run.started_at)?.started_at ?? null
  } finally {
    db.close()
  }

  const say = (line: string) => {
    out(line)
    log(line)
  }
  say(`scheduled run #${run.id}: mode ${settings.mode}, host ${settings.host}, in ${options.workspace}`)

  const signIn = hostDirectory().signIn(settings.host)
  const signInError = (trace: HostRunTrace): string | null => {
    if (signIn === null) return null
    const problem = signIn.problem(trace)
    if (problem === 'signed_out') return signedOutError(signIn.fix)
    if (problem === 'expiring') say(signInEndingWarning(signIn.fix))
    return null
  }

  const session = async (prompt: string, budgetMs: number): Promise<{ exitCode: number | null; error: string | null }> => {
    const argv = hostDirectory().headlessArgv(settings.host, prompt)
    log(`prompt: ${argv.at(-1)}`)
    try {
      const result = await options.runHost(argv, {
        cwd: options.workspace,
        env: { ...(options.env ?? process.env), JOBDUCK_HOME: options.home },
        timeoutMs: budgetMs,
        logPath,
      })
      return { exitCode: result.exitCode, error: signInError(hostRunTrace(result)) ?? failure(result, timeoutMs) }
    } catch (spawnError) {
      return { exitCode: null, error: `could not start ${argv[0]}: ${message(spawnError)}` }
    }
  }

  let { exitCode, error } = await session(schedulePrompt('find_only', lastStartedAt, startedAt), timeoutMs)
  if (settings.mode === 'apply' && error === null) {
    let open: ApplyPromptRow[] | null = null
    try {
      db = openMigratedStore(options.home)
      try {
        open = openApplications(db, options.home)
      } finally {
        db.close()
      }
    } catch (prepareError) {
      exitCode = null
      error = `could not prepare the apply session: ${message(prepareError)}`
    }
    const remainingMs = timeoutMs - (now().getTime() - startedAt.getTime())
    if (open?.length === 0) {
      say(NO_OPEN_APPLICATIONS)
    } else if (open !== null && remainingMs <= 0) {
      error = `${timedOutAfter(timeoutMs)} before the apply session could start`
    } else if (open !== null) {
      ({ exitCode, error } = await session(applyPrompt(open), remainingMs))
    }
  }

  if (settings.sort_mail) {
    const remainingMs = timeoutMs - (now().getTime() - startedAt.getTime())
    say(await scheduledMailSort(options, settings.host, remainingMs, now, log))
  }

  const finishedAt = now().toISOString()
  db = openMigratedStore(options.home)
  try {
    const counts = runCounts(db, run.started_at, finishedAt)
    run = finishRun(db, run.id, { finishedAt, exitCode, counts, error })
  } finally {
    db.close()
  }
  const summary = `scheduled run #${run.id} finished: found ${run.found}, applied ${run.applied}, pending ${run.pending}`
    + `${error ? `; ${error}` : ''}`
  if (error) err(summary)
  else out(summary)
  log(summary)
  return { status: 'finished', exitCode: exitCode === 0 && error === null ? 0 : 1, run }
}
