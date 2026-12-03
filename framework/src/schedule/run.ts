import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { type Db, openDb } from '../db/client'
import { type ApplicationStatus, type ApplicationWithPosting, listApplicationsWithPostings } from '../db/applications'
import { migrate } from '../db/migrate'
import {
  type ScheduleMode, type ScheduledRun, finishRun, lastSuccessfulRun, runCounts, startRun,
} from '../db/scheduled-runs'
import { readStoredPermissions } from '../config/permissions'
import { hostById } from '../hosts'
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE, dbPath, permissionsPath } from '../paths'
import { MS_PER_DAY, MS_PER_MINUTE } from '../time'
import { readSchedule } from './settings'
import type { HostRunner } from './system'

export const DEFAULT_TIMEOUT_MINUTES = 45
export const DEFAULT_TIMEOUT_MS = DEFAULT_TIMEOUT_MINUTES * MS_PER_MINUTE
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

/** The fixed prompt for each mode. It names the mode so the find and apply skills recognise the unattended run. */
export function schedulePrompt(mode: ScheduleMode, lastStartedAt: string | null, now: Date): string {
  const days = postedWithinDays(lastStartedAt, now)
  const since = lastStartedAt === null ? 'no earlier scheduled run' : `the last scheduled run started ${lastStartedAt}`
  const window = `posted_within_days: ${days} (${since})`
  if (mode === 'find_only') {
    return `${PROMPT_PREFIX}, mode: find_only. ${UNATTENDED_NOTE} Run the find skill for postings since the last scheduled run, `
      + `with ${window}, and save the shortlist: record_application with status "saved" for each shortlisted posting `
      + 'that is not already tracked. Do not apply. End with the find skill\'s output.'
  }
  return `${PROMPT_PREFIX}, mode: apply. ${UNATTENDED_NOTE} Run the apply skill as a scheduled unattended run, following its `
    + `Unattended rules; discover with the find skill using ${window}. End with the apply skill's report.`
}

export type ApplyPromptRow = Pick<ApplicationWithPosting, 'id' | 'url'>

/**
 * The prompt of a scheduled run's apply session, started fresh after the find session: it names the open applications
 * to work on, and only those, so the session needs none of find's context.
 */
export function applyPrompt(rows: readonly ApplyPromptRow[]): string {
  const list = rows.map((row) => `#${row.id} ${row.url}`).join('; ')
  return `${PROMPT_PREFIX}, mode: apply. ${UNATTENDED_NOTE} Run the apply skill as a scheduled unattended run, following its `
    + `Unattended rules, on these tracked applications only (application id, then URL): ${list}. `
    + 'Do not run the find skill and do not apply to anything else. End with the apply skill\'s report.'
}

/** The open applications an apply session works on, newest first, at most `[apply] max_per_run` of them. */
function openApplications(db: Db, home: string): ApplyPromptRow[] {
  const limit = readStoredPermissions(permissionsPath(home)).permissions.apply.max_per_run
  return listApplicationsWithPostings(db, { status: [...OPEN_APPLICATION_STATUSES], limit })
    .map(({ id, url }) => ({ id, url }))
}

const localDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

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

function openMigrated(home: string) {
  mkdirSync(home, { recursive: true, mode: PRIVATE_DIR_MODE })
  const db = openDb(dbPath(home))
  try {
    migrate(db)
  } catch (error) {
    db.close()
    throw error
  }
  return db
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function failure(result: { exitCode: number | null; timedOut: boolean }, timeoutMs: number): string | null {
  if (result.timedOut) return `timed out after ${Math.round(timeoutMs / MS_PER_MINUTE)} min and was stopped`
  if (result.exitCode === null) return 'the agent host was killed by a signal'
  if (result.exitCode !== 0) return `the agent host exited with code ${result.exitCode}`
  return null
}

/**
 * One scheduled run: record a scheduled_runs row (refusing while another run is in flight), start the configured host
 * headless in the workspace with the find prompt and a timeout and, in apply mode after a successful find, a fresh
 * apply session naming the open applications; then store the first failure (or the last exit code) and the database
 * changes of the whole run window. Output goes to `<home>/logs/schedule-<date>.log`.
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

  let db = openMigrated(options.home)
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

  const intro = `scheduled run #${run.id}: mode ${settings.mode}, host ${settings.host}, in ${options.workspace}`
  out(intro)
  log(intro)

  const session = async (prompt: string): Promise<{ exitCode: number | null; error: string | null }> => {
    const argv = hostById(settings.host).headless(prompt)
    log(`prompt: ${argv.at(-1)}`)
    try {
      const result = await options.runHost(argv, {
        cwd: options.workspace,
        env: { ...(options.env ?? process.env), JOBDUCK_HOME: options.home },
        timeoutMs,
        logPath,
      })
      return { exitCode: result.exitCode, error: failure(result, timeoutMs) }
    } catch (spawnError) {
      return { exitCode: null, error: `could not start ${argv[0]}: ${message(spawnError)}` }
    }
  }

  let { exitCode, error } = await session(schedulePrompt('find_only', lastStartedAt, startedAt))
  if (settings.mode === 'apply' && error === null) {
    db = openMigrated(options.home)
    let open: ApplyPromptRow[]
    try {
      open = openApplications(db, options.home)
    } finally {
      db.close()
    }
    if (open.length === 0) {
      out(NO_OPEN_APPLICATIONS)
      log(NO_OPEN_APPLICATIONS)
    } else {
      ({ exitCode, error } = await session(applyPrompt(open)))
    }
  }

  const finishedAt = now().toISOString()
  db = openMigrated(options.home)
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
