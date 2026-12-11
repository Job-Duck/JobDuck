import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, TEST_MAIL_ACCOUNT, migratedDb, recordReportedThreads, sandbox } from './helpers'
import {
  runScheduleInstall, runScheduleRemove, runScheduleRun, runScheduleStatus, jobduckProgram,
} from '../src/cli/commands/schedule'
import { loadPermissions, readStoredPermissions, writePermissions } from '../src/engine/permissions/permissions'
import { handleApi } from '../src/dashboard/api'
import { createApplication, setStatus } from '../src/engine/db/applications'
import { openDb } from '../src/engine/db/client'
import { upsertPosting } from '../src/engine/db/postings'
import { ABANDONED_ERROR, type ScheduledRun } from '../src/engine/db/scheduled-runs'
import { HOST_DIRECTORY, HOST_IDS, adapterById } from '../src/adapters/registry'
import { dbPath, ensureHome, permissionsPath } from '../src/engine/common/paths'
import { BINARY_NAME_ENV } from '../src/engine/common/binary'
import {
  jobName, launchAgentPath, nextRunAt, readCrontab, scheduleHash, withCrontabJob, withoutCrontabJob,
} from '../src/engine/schedule/jobs'
import {
  HELD_NOTE_MARKER, MAX_WINDOW_DAYS, NO_OPEN_APPLICATIONS, NO_TIME_FOR_MAIL_SORT, OPEN_APPLICATIONS_UNREADABLE, applyPrompt,
  postedWithinDays, schedulePrompt, signInEndingWarning, signedOutError,
} from '../src/engine/schedule/run'
import {
  type Exec, type ExecResult, type HostRunOptions, type HostRunner, type ScheduleFs, pathOf,
} from '../src/engine/schedule/system'
import { CLAUDE_FLAGS, CLAUDE_GMAIL_CONNECTOR, CLAUDE_SIGN_IN_FIX } from '../src/adapters/claude-code'
import { type MailSort, finishMailSort, startMailSort } from '../src/engine/db/mail-sorts'
import { MAIL_ACCOUNT_NOT_SET_ERROR, MAIL_PRECHECK_TIMEOUT_MS, SORT_MAIL_TIMEOUT_MS } from '../src/engine/mail/run-sort-mail'
import { RESULT_MARKER } from '../src/engine/mail/sort-mail'
import { SETTINGS_GROUPS } from '../web/src/lib/forms'
import { withAgentChoices } from '../web/src/lib/agent-settings'
import { runCounts as cardCounts, runTimeLine, scheduleLine, showScheduleCard } from '../web/src/lib/schedule'

let box: Sandbox
beforeEach(() => {
  box = sandbox()
  ensureHome(box.home)
})
afterEach(() => box.cleanup())

/** An in-memory file system: nothing the schedule commands write reaches the disk. */
function memoryFs(seed: Record<string, string> = {}): ScheduleFs & { files: Map<string, string> } {
  const files = new Map(Object.entries(seed))
  return {
    files,
    read: (path) => files.get(path) ?? null,
    write: (path, content) => void files.set(path, content),
    remove: (path) => void files.delete(path),
  }
}

interface Call {
  argv: string[]
  input?: string
}

/** A recording exec: never runs a real command. `answer` decides each result by the joined argv. */
function fakeExec(answer: (line: string) => Partial<ExecResult> = () => ({})): Exec & { calls: Call[] } {
  const calls: Call[] = []
  const exec = ((argv, options) => {
    calls.push({ argv, ...(options?.input === undefined ? {} : { input: options.input }) })
    return { code: 0, stdout: '', stderr: '', ...answer(argv.join(' ')) }
  }) as Exec & { calls: Call[] }
  exec.calls = calls
  return exec
}

const PROGRAM = ['/opt/jobduck/bin/jobduck']
const PATH_ENV = '/usr/local/bin:/usr/bin:/bin'

function deps(platform: NodeJS.Platform, exec: Exec, fs: ScheduleFs) {
  const out: string[] = []
  const err: string[] = []
  return {
    out, err,
    options: {
      workspace: box.workspace, home: box.home, platform, userHome: box.userHome, uid: 501, pathEnv: PATH_ENV, program: PROGRAM,
      exec, fs, out: (line: string) => out.push(line), err: (line: string) => err.push(line),
    },
  }
}

const setSchedule = (patch: Record<string, unknown>) => {
  const stored = readStoredPermissions(permissionsPath(box.home))
  writePermissions({ ...stored.permissions, schedule: { ...stored.permissions.schedule, ...patch } }, stored.revision,
    permissionsPath(box.home))
}

const schedule = () => loadPermissions(permissionsPath(box.home)).schedule
const mutating = (exec: { calls: Call[] }) =>
  exec.calls.filter(({ argv }) => !['crontab -l', 'systemctl --user show-environment'].includes(argv.join(' ')) && argv[1] !== '/Query')

const BYPASS = /dangerously|skip-permissions|bypass|yolo|full-auto|--yes\b|^-y$|approval-mode|permission-mode|--allowedTools|--allow-all/i

describe('install', () => {
  test('macOS writes a LaunchAgent plist for the configured time and bootstraps it in the gui domain', async () => {
    const exec = fakeExec()
    const fs = memoryFs()
    const { options } = deps('darwin', exec, fs)
    expect(await runScheduleInstall({ ...options, time: '07:30', host: 'claude' })).toBe(0)
    const label = jobName('launchd', box.home)
    const path = join(box.userHome, 'Library', 'LaunchAgents', `${label}.plist`)
    expect(label).toBe(`jobduck.schedule.${scheduleHash(box.home)}`)
    const plist = fs.files.get(path)!
    expect(plist).toContain(`<key>Label</key><string>${label}</string>`)
    expect(plist).toContain('<dict><key>Hour</key><integer>7</integer><key>Minute</key><integer>30</integer></dict>')
    expect(plist).toContain(`<key>JOBDUCK_HOME</key><string>${box.home}</string>`)
    expect(plist).toContain(`<key>PATH</key><string>${PATH_ENV}</string>`)
    expect(plist).toContain(`<key>WorkingDirectory</key><string>${box.workspace}</string>`)
    for (const arg of [...PROGRAM, 'schedule', 'run', '--workspace', box.workspace]) expect(plist).toContain(`<string>${arg}</string>`)
    expect(exec.calls.map((call) => call.argv)).toEqual([
      ['launchctl', 'bootout', `gui/501/${label}`],
      ['launchctl', 'bootstrap', 'gui/501', path],
    ])
    expect(schedule()).toEqual({ enabled: true, time: '07:30', mode: 'find_only', sort_mail: false, host: 'claude' })
  })

  test('Linux with a systemd user manager writes a service and a timer and enables the timer', async () => {
    const exec = fakeExec()
    const fs = memoryFs()
    const { options } = deps('linux', exec, fs)
    expect(await runScheduleInstall({ ...options, time: '06:05' })).toBe(0)
    const name = jobName('systemd', box.home)
    const dir = join(box.userHome, '.config', 'systemd', 'user')
    const service = fs.files.get(join(dir, `${name}.service`))!
    const timer = fs.files.get(join(dir, `${name}.timer`))!
    expect(timer).toContain('OnCalendar=*-*-* 06:05:00')
    expect(timer).toContain('Persistent=true')
    expect(timer).toContain('WantedBy=timers.target')
    expect(service).toContain('Type=oneshot')
    expect(service).toContain(`Environment="JOBDUCK_HOME=${box.home}"`)
    expect(service).toContain(`WorkingDirectory=${box.workspace}`)
    expect(service).toContain(`ExecStart="${PROGRAM[0]}" "schedule" "run" "--workspace" "${box.workspace}"`)
    expect(mutating(exec).map((call) => call.argv)).toEqual([
      ['systemctl', '--user', 'daemon-reload'],
      ['systemctl', '--user', 'enable', '--now', `${name}.timer`],
    ])
    expect(schedule().enabled).toBe(true)
  })

  test('Linux without systemctl --user falls back to a tagged crontab line and keeps the other lines', async () => {
    const other = '0 1 * * * /usr/bin/true # mine\n'
    let crontab = other
    const exec = fakeExec((line) => {
      if (line === 'systemctl --user show-environment') return { code: 1, stderr: 'Failed to connect to bus' }
      if (line === 'crontab -l') return { stdout: crontab }
      return {}
    })
    const fs = memoryFs()
    const { options } = deps('linux', exec, fs)
    expect(await runScheduleInstall({ ...options, time: '21:45' })).toBe(0)
    const write = exec.calls.find((call) => call.argv.join(' ') === 'crontab -')!
    const tag = `# ${jobName('crontab', box.home)}`
    const lines = write.input!.trimEnd().split('\n')
    expect(lines[0]).toBe(other.trimEnd())
    expect(lines[1]).toStartWith(`45 21 * * * cd '${box.workspace}' && JOBDUCK_HOME='${box.home}' PATH='${PATH_ENV}' `)
    expect(lines[1]).toContain(`'${PROGRAM[0]}' 'schedule' 'run' '--workspace' '${box.workspace}'`)
    expect(lines[1]).toEndWith(tag)
    expect(fs.files.size).toBe(0)

    crontab = write.input!
    exec.calls.length = 0
    expect(await runScheduleInstall({ ...options, time: '22:00' })).toBe(0)
    const again = exec.calls.find((call) => call.argv.join(' ') === 'crontab -')!.input!.trimEnd().split('\n')
    expect(again).toHaveLength(2)
    expect(again[1]).toStartWith('0 22 * * * ')

    crontab = exec.calls.find((call) => call.argv.join(' ') === 'crontab -')!.input!
    exec.calls.length = 0
    expect(await runScheduleRemove(options)).toBe(0)
    expect(exec.calls.find((call) => call.argv.join(' ') === 'crontab -')!.input).toBe(other)
    expect(schedule().enabled).toBe(false)
  })

  test('Windows creates a daily Task Scheduler task for the time and a run.cmd that sets JOBDUCK_HOME', async () => {
    const exec = fakeExec()
    const fs = memoryFs()
    const { options } = deps('win32', exec, fs)
    expect(await runScheduleInstall({ ...options, time: '08:15' })).toBe(0)
    const name = jobName('schtasks', box.home)
    const [script, content] = [...fs.files.entries()][0]!
    expect(script).toEndWith('run.cmd')
    expect(content).toContain(`set "JOBDUCK_HOME=${box.home}"`)
    expect(content).toContain(`cd /d "${box.workspace}"`)
    expect(content).toContain(`"${PROGRAM[0]}" "schedule" "run" "--workspace" "${box.workspace}"`)
    expect(exec.calls.map((call) => call.argv)).toEqual([
      ['schtasks', '/Create', '/SC', 'DAILY', '/ST', '08:15', '/TN', name, '/TR', script!, '/F'],
    ])
  })

  test('--dry-run prints the files and commands and writes nothing', async () => {
    const before = readFileSync(permissionsPath(box.home), 'utf8')
    for (const platform of ['darwin', 'linux', 'win32'] as const) {
      const exec = fakeExec()
      const fs = memoryFs()
      const { options, out } = deps(platform, exec, fs)
      expect(await runScheduleInstall({ ...options, dryRun: true })).toBe(0)
      expect(fs.files.size).toBe(0)
      expect(mutating(exec)).toEqual([])
      expect(out.some((line) => line.includes('JOBDUCK_HOME'))).toBe(true)
      expect(out.some((line) => line.startsWith('Would run: '))).toBe(true)
      expect(out.at(-1)).toBe('Dry run: nothing written or run.')
    }
    expect(readFileSync(permissionsPath(box.home), 'utf8')).toBe(before)
  })

  test('a bad --time is refused before anything is written', async () => {
    const exec = fakeExec()
    const fs = memoryFs()
    const { options, err } = deps('darwin', exec, fs)
    expect(await runScheduleInstall({ ...options, time: '25:00' })).toBe(2)
    expect(err[0]).toContain('HH:MM')
    expect(exec.calls).toEqual([])
    expect(schedule().enabled).toBe(false)
  })

  test('a failing scheduler command leaves [schedule] off and removes the file install just wrote', async () => {
    const exec = fakeExec((line) => (line.startsWith('launchctl bootstrap') ? { code: 5, stderr: 'Bootstrap failed' } : {}))
    const fs = memoryFs()
    const { options, err } = deps('darwin', exec, fs)
    expect(await runScheduleInstall(options)).toBe(1)
    expect(err.at(-1)).toContain('Bootstrap failed')
    expect(err.at(-1)).toContain('the files it wrote were put back')
    expect(fs.files.size).toBe(0)
    expect(schedule().enabled).toBe(false)
  })

  test('a failing scheduler command puts back a file that was there before install', async () => {
    const old = '<?xml version="1.0"?><plist version="1.0"><dict/></plist>\n'
    const fs = memoryFs({ [launchAgentPath({ home: box.home, workspace: box.workspace, time: '08:00', program: PROGRAM, userHome: box.userHome })]: old })
    const exec = fakeExec((line) => (line.startsWith('launchctl bootstrap') ? { code: 5 } : {}))
    const { options } = deps('darwin', exec, fs)
    expect(await runScheduleInstall(options)).toBe(1)
    expect([...fs.files.values()]).toEqual([old])
  })

  test('a failing systemctl removes both units install wrote', async () => {
    const exec = fakeExec((line) => (line.includes('enable --now') ? { code: 1, stderr: 'Failed to enable unit' } : {}))
    const fs = memoryFs()
    const { options } = deps('linux', exec, fs)
    expect(await runScheduleInstall(options)).toBe(1)
    expect(fs.files.size).toBe(0)
    expect(schedule().enabled).toBe(false)
  })

  test('the default host is the first one registered for the workspace, else claude', async () => {
    const { options } = deps('darwin', fakeExec(), memoryFs())
    expect(await runScheduleInstall(options)).toBe(0)
    expect(schedule().host).toBe('claude')
  })
})

describe('crontab safety', () => {
  const NO_SYSTEMD = { code: 1, stderr: 'Failed to connect to bus' }
  const crontabExec = (list: Partial<ExecResult>) => fakeExec((line) => {
    if (line === 'systemctl --user show-environment') return NO_SYSTEMD
    if (line === 'crontab -l') return list
    return {}
  })
  const writes = (exec: { calls: Call[] }) => exec.calls.filter((call) => call.argv.join(' ') === 'crontab -')

  test('readCrontab: only "no crontab for <user>" is empty, 127 is no crontab command, anything else is an error', () => {
    expect(readCrontab({ code: 0, stdout: 'a\n', stderr: '' })).toEqual({ kind: 'text', text: 'a\n' })
    expect(readCrontab({ code: 1, stdout: '', stderr: 'no crontab for user\n' })).toEqual({ kind: 'none' })
    expect(readCrontab({ code: 1, stdout: '', stderr: 'crontab: no crontab for user\n' })).toEqual({ kind: 'none' })
    expect(readCrontab({ code: 127, stdout: '', stderr: 'Executable not found in $PATH: "crontab"' })).toEqual({ kind: 'unavailable' })
    for (const result of [
      { code: 1, stdout: '', stderr: "crontab: can't open your crontab file: Permission denied" },
      { code: 1, stdout: '', stderr: '' },
      { code: 2, stdout: '', stderr: 'crontab: unexpected error' },
    ]) expect(readCrontab(result).kind).toBe('error')
  })

  for (const command of ['install', 'remove'] as const) {
    test(`${command} aborts and writes nothing when crontab -l fails for another reason`, async () => {
      setSchedule({ enabled: true })
      const before = readFileSync(permissionsPath(box.home), 'utf8')
      const exec = crontabExec({ code: 1, stderr: "crontab: can't open your crontab file: Permission denied" })
      const fs = memoryFs()
      const { options, err } = deps('linux', exec, fs)
      for (const dryRun of [true, false]) {
        const run = command === 'install' ? runScheduleInstall : runScheduleRemove
        expect(await run({ ...options, dryRun })).toBe(1)
        expect(err.at(-1)).toContain('crontab -l failed (exit 1): crontab: can\'t open your crontab file: Permission denied')
      }
      expect(writes(exec)).toEqual([])
      expect(mutating(exec)).toEqual([])
      expect(fs.files.size).toBe(0)
      expect(readFileSync(permissionsPath(box.home), 'utf8')).toBe(before)
    })
  }

  test('"no crontab for <user>" installs a crontab holding only the Job Duck line', async () => {
    const exec = crontabExec({ code: 1, stderr: 'no crontab for user' })
    const { options } = deps('linux', exec, memoryFs())
    expect(await runScheduleInstall(options)).toBe(0)
    const input = writes(exec)[0]!.input!
    expect(input.split('\n')).toHaveLength(2)
    expect(input).toEndWith(`# ${jobName('crontab', box.home)}\n`)
  })

  test('without systemd or a crontab command install refuses; with systemd it does not need crontab', async () => {
    const missing = { code: 127, stderr: 'Executable not found in $PATH: "crontab"' }
    const noCron = crontabExec(missing)
    const fs = memoryFs()
    const { options, err } = deps('linux', noCron, fs)
    expect(await runScheduleInstall(options)).toBe(1)
    expect(err.at(-1)).toContain('neither systemctl --user nor crontab is available')
    expect(mutating(noCron)).toEqual([])
    expect(schedule().enabled).toBe(false)

    const systemd = fakeExec((line) => (line === 'crontab -l' ? missing : {}))
    expect(await runScheduleInstall({ ...options, exec: systemd })).toBe(0)
    expect(fs.files.size).toBe(2)
  })

  test('every line that is not Job Duck\'s is kept byte-for-byte, blank lines, CRLF and a missing final newline included', async () => {
    const tag = `# ${jobName('crontab', box.home)}`
    const head = 'SHELL=/bin/sh\n\n# nightly backup\n0 1 * * * /usr/bin/true\r\n\n\n'
    const tail = '\t\n30 2 * * 0 /usr/bin/false # keep me'
    const stale = `0 6 * * * old command ${tag}\n`
    const crontab = `${head}${stale}${tail}`
    expect(withoutCrontabJob(crontab, box.home)).toBe(`${head}${tail}`)
    expect(withCrontabJob(crontab, box.home, `NEW ${tag}`)).toBe(`${head}${tail}\nNEW ${tag}\n`)
    expect(withCrontabJob('', box.home, `NEW ${tag}`)).toBe(`NEW ${tag}\n`)
    expect(withoutCrontabJob(`a\n${stale}`, box.home)).toBe('a\n')
    const other = `0 6 * * * other ${`# ${jobName('crontab', `${box.home}-other`)}`}\n`
    expect(withoutCrontabJob(`${other}${stale}`, box.home)).toBe(other)

    let current = crontab
    const exec = fakeExec((line) => {
      if (line === 'systemctl --user show-environment') return NO_SYSTEMD
      if (line === 'crontab -l') return { stdout: current }
      return {}
    })
    const { options } = deps('linux', exec, memoryFs())
    expect(await runScheduleInstall(options)).toBe(0)
    current = writes(exec).at(-1)!.input!
    expect(current.startsWith(`${head}${tail}\n`)).toBe(true)
    expect(current.match(new RegExp(tag, 'g'))).toHaveLength(1)
    expect(await runScheduleRemove(options)).toBe(0)
    expect(writes(exec).at(-1)!.input).toBe(`${head}${tail}\n`)
  })

  test('status says the job is unknown when the crontab cannot be read', async () => {
    const { options, out } = deps('linux', crontabExec({ code: 1, stderr: 'Permission denied' }), memoryFs())
    expect(await runScheduleStatus(options)).toBe(0)
    expect(out).toContain('Job: unknown (crontab -l failed (exit 1): Permission denied)')
  })
})

test('pathOf reads PATH whatever its case, preferring PATH', () => {
  expect(pathOf({ Path: 'C:\\bin' })).toBe('C:\\bin')
  expect(pathOf({ path: '/usr/bin' })).toBe('/usr/bin')
  expect(pathOf({ PATH: '/opt/bin', Path: 'C:\\bin' })).toBe('/opt/bin')
  expect(pathOf({})).toBe('')
})

describe('remove and status', () => {
  test('macOS remove boots the job out and deletes the plist; --dry-run first changes nothing', async () => {
    const exec = fakeExec()
    const fs = memoryFs()
    const { options } = deps('darwin', exec, fs)
    await runScheduleInstall(options)
    expect(fs.files.size).toBe(1)
    exec.calls.length = 0
    expect(await runScheduleRemove({ ...options, dryRun: true })).toBe(0)
    expect(fs.files.size).toBe(1)
    expect(exec.calls).toEqual([])
    expect(schedule().enabled).toBe(true)

    expect(await runScheduleRemove(options)).toBe(0)
    expect(fs.files.size).toBe(0)
    expect(exec.calls.map((call) => call.argv)).toEqual([['launchctl', 'bootout', `gui/501/${jobName('launchd', box.home)}`]])
    expect(schedule().enabled).toBe(false)
  })

  test('Linux remove disables the timer, deletes both units and reloads systemd', async () => {
    const exec = fakeExec()
    const fs = memoryFs()
    const { options } = deps('linux', exec, fs)
    await runScheduleInstall(options)
    expect(fs.files.size).toBe(2)
    exec.calls.length = 0
    expect(await runScheduleRemove(options)).toBe(0)
    expect(fs.files.size).toBe(0)
    const name = jobName('systemd', box.home)
    expect(mutating(exec).map((call) => call.argv)).toEqual([
      ['systemctl', '--user', 'disable', '--now', `${name}.timer`],
      ['systemctl', '--user', 'daemon-reload'],
    ])
  })

  test('Windows remove deletes the task and run.cmd', async () => {
    const exec = fakeExec()
    const fs = memoryFs()
    const { options } = deps('win32', exec, fs)
    await runScheduleInstall(options)
    exec.calls.length = 0
    expect(await runScheduleRemove(options)).toBe(0)
    expect(fs.files.size).toBe(0)
    expect(mutating(exec).map((call) => call.argv)).toEqual([['schtasks', '/Delete', '/TN', jobName('schtasks', box.home), '/F']])
  })

  test('remove with no job installed only turns the setting off', async () => {
    setSchedule({ enabled: true })
    const exec = fakeExec((line) => (line.startsWith('schtasks /Query') ? { code: 1 } : {}))
    const { options, out } = deps('win32', exec, memoryFs())
    expect(await runScheduleRemove(options)).toBe(0)
    expect(out[0]).toBe('No OS job is installed for this Job Duck home.')
    expect(mutating(exec)).toEqual([])
    expect(schedule().enabled).toBe(false)
  })

  test('status reports the job, the next run, an out-of-date job and the last run', async () => {
    const fs = memoryFs()
    const now = new Date(2026, 10, 17, 9, 0)
    const { options, out } = deps('darwin', fakeExec(), fs)
    await runScheduleInstall({ ...options, time: '08:00' })
    expect(await runScheduleStatus({ ...options, now: () => now })).toBe(0)
    expect(out).toContain(`Job: launchd ${jobName('launchd', box.home)} installed`)
    expect(out).toContain(`Next run: ${new Date(2026, 10, 18, 8, 0).toLocaleString()}`)
    expect(out).toContain('Last run: none yet')

    setSchedule({ time: '09:30' })
    const db = migratedDb(box.home)
    db.prepare(`INSERT INTO scheduled_runs (started_at, finished_at, mode, host, exit_code, found, applied, pending)
      VALUES ('2026-11-16T13:00:00.000Z', '2026-11-16T13:20:00.000Z', 'find_only', 'claude', 0, 4, 0, 1)`).run()
    db.close()
    out.length = 0
    await runScheduleStatus({ ...options, now: () => now })
    expect(out.some((line) => line.startsWith('The installed job differs from [schedule]'))).toBe(true)
    expect(out.find((line) => line.startsWith('Last run:'))).toContain('found 4, applied 0, pending 1')
  })

  test('status shows the last mail sort in text and --json, and none before the first', async () => {
    const { options, out } = deps('darwin', fakeExec(), memoryFs())
    expect(await runScheduleStatus(options)).toBe(0)
    expect(out).toContain('Last mail sort: none yet')
    out.length = 0
    await runScheduleStatus({ ...options, json: true })
    expect(JSON.parse(out.join('\n')).last_mail_sort).toBeNull()

    const startedAt = '2026-11-16T13:00:00.000Z'
    const db = migratedDb(box.home)
    const sort = startMailSort(db, { source: 'schedule', host: 'claude', now: new Date(startedAt) })
    if (!('started' in sort)) throw new Error('expected a started sort')
    finishMailSort(db, sort.started.id, {
      finishedAt: '2026-11-16T13:05:00.000Z', outcome: { outcome: 'sorted', applications: 3, rejections: 1, untouched: 12 },
    })
    db.close()
    out.length = 0
    await runScheduleStatus(options)
    expect(out.at(-1)).toBe(`Last mail sort: sorted 3 applications, 1 rejection, 12 untouched (schedule, ${new Date(startedAt).toLocaleString()})`)
    out.length = 0
    await runScheduleStatus({ ...options, json: true })
    expect(JSON.parse(out.join('\n')).last_mail_sort).toMatchObject({ id: sort.started.id, outcome: 'sorted', applications: 3, source: 'schedule' })
  })

  test('status and a dry run from a branch build read the real store and create no copy', async () => {
    migratedDb(box.home).close()
    process.env[BINARY_NAME_ENV] = 'jobduck-feat-x'
    try {
      const { options, out } = deps('darwin', fakeExec(), memoryFs())
      expect(await runScheduleStatus(options)).toBe(0)
      expect(out).toContain('Last run: none yet')
      setSchedule({ enabled: true, host: 'claude' })
      expect(await runScheduleRun({ ...options, dryRun: true, runHost: async () => {
        throw new Error('must not run')
      } })).toBe(0)
      expect(existsSync(join(box.home, 'copies'))).toBe(false)
    } finally {
      delete process.env[BINARY_NAME_ENV]
    }
  })

  test('nextRunAt is later today before the time and tomorrow after it', () => {
    expect(nextRunAt('08:00', new Date(2026, 0, 5, 7, 59))).toEqual(new Date(2026, 0, 5, 8, 0))
    expect(nextRunAt('08:00', new Date(2026, 0, 5, 8, 0))).toEqual(new Date(2026, 0, 6, 8, 0))
  })
})

describe('run', () => {
  const runs = () => {
    const db = openDb(dbPath(box.home))
    const rows = db.prepare('SELECT * FROM scheduled_runs ORDER BY id').all() as ScheduledRun[]
    db.close()
    return rows
  }

  function runOptions(runHost: HostRunner, extra: Record<string, unknown> = {}) {
    const out: string[] = []
    const err: string[] = []
    return {
      out, err,
      options: {
        workspace: box.workspace, home: box.home, userHome: box.userHome, runHost, env: { PATH: PATH_ENV },
        out: (line: string) => out.push(line), err: (line: string) => err.push(line), ...extra,
      },
    }
  }

  test('a run records a finished row with the exit code and the database changes the host made', async () => {
    setSchedule({ enabled: true, host: 'claude', mode: 'find_only' })
    const seen: { argv: string[]; cwd: string; home?: string }[] = []
    const runHost: HostRunner = async (argv, options) => {
      seen.push({ argv, cwd: options.cwd, home: options.env.JOBDUCK_HOME })
      const db = openDb(dbPath(box.home))
      const posting = (n: number) => upsertPosting(db, {
        source: 'agent', url: `https://example.com/jobs/${n}`, title: `Engineer ${n}`, company: 'Acme',
      })
      createApplication(db, { postingId: posting(1).id })
      const second = createApplication(db, { postingId: posting(2).id })
      createApplication(db, { postingId: posting(3).id, status: 'pending', pendingReason: 'Solve the CAPTCHA, then tell me to continue.' })
      setStatus(db, second.id, 'applied')
      db.close()
      return { exitCode: 0, timedOut: false, output: '', stdout: '' }
    }
    const { options } = runOptions(runHost)
    expect(await runScheduleRun(options)).toBe(0)
    expect(seen).toHaveLength(1)
    expect(seen[0]!.argv.slice(0, 2)).toEqual(['claude', '-p'])
    expect(seen[0]!.argv[2]).toContain('Job Duck scheduled run, mode: find_only')
    expect(seen[0]!.argv[2]).toContain(`posted_within_days: ${MAX_WINDOW_DAYS}`)
    expect(seen[0]!.cwd).toBe(box.workspace)
    expect(seen[0]!.home).toBe(box.home)
    const [row] = runs()
    expect(row).toMatchObject({ mode: 'find_only', host: 'claude', exit_code: 0, found: 3, applied: 1, pending: 1, error: null })
    expect(row!.finished_at).not.toBeNull()
    const logs = readdirSync(join(box.home, 'logs'))
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatch(/^schedule-\d{4}-\d{2}-\d{2}\.log$/)
    expect(readFileSync(join(box.home, 'logs', logs[0]!), 'utf8')).toContain('found 3, applied 1, pending 1')
  })

  test('the next run searches since the last successful one', async () => {
    setSchedule({ enabled: true, host: 'codex', mode: 'apply' })
    const db = migratedDb(box.home)
    const yesterday = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString()
    db.prepare(`INSERT INTO scheduled_runs (started_at, finished_at, mode, host, exit_code)
      VALUES (?, ?, 'apply', 'codex', 0)`).run(yesterday, yesterday)
    db.close()
    let prompt = ''
    const { options } = runOptions(async (argv) => {
      expect(argv.slice(0, 2)).toEqual(['codex', 'exec'])
      prompt = argv[2]!
      return { exitCode: 0, timedOut: false, output: '', stdout: '' }
    })
    expect(await runScheduleRun(options)).toBe(0)
    expect(prompt).toContain('Job Duck scheduled run, mode: find_only')
    expect(prompt).toContain('posted_within_days: 2')
    expect(prompt).toContain(`the last scheduled run started ${yesterday}`)
  })

  describe('apply mode', () => {
    const seed = () => {
      const db = migratedDb(box.home)
      const posting = (n: number) => upsertPosting(db, {
        source: 'agent', url: `https://example.com/jobs/${n}`, title: `Engineer ${n}`, company: 'Acme',
      })
      const saved = createApplication(db, { postingId: posting(1).id })
      const pending = createApplication(db, { postingId: posting(2).id, status: 'pending', pendingReason: 'Solve the CAPTCHA.' })
      const applied = createApplication(db, { postingId: posting(3).id })
      setStatus(db, applied.id, 'applied')
      db.close()
      return { saved, pending, applied }
    }
    const recording = (exitCodes: number[] = []) => {
      const prompts: string[] = []
      const runHost: HostRunner = async (argv) => {
        prompts.push(argv.at(-1)!)
        return { exitCode: exitCodes[prompts.length - 1] ?? 0, timedOut: false, output: '', stdout: '' }
      }
      return { prompts, runHost }
    }
    const ids = (prompt: string) => [...prompt.matchAll(/#(\d+) /g)].map((match) => Number(match[1])).sort()

    test('a find session, then a fresh apply session naming exactly the open applications', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      const { saved, pending, applied } = seed()
      const { prompts, runHost } = recording()
      expect(await runScheduleRun(runOptions(runHost).options)).toBe(0)
      expect(prompts).toHaveLength(2)
      expect(prompts[0]).toContain('Job Duck scheduled run, mode: find_only')
      expect(prompts[1]).toStartWith('Job Duck scheduled run, mode: apply')
      expect(prompts[1]).toContain('Do not run the find skill')
      expect(ids(prompts[1]!)).toEqual([saved.id, pending.id].sort())
      expect(ids(prompts[1]!)).not.toContain(applied.id)
      expect(prompts[1]).toContain('https://example.com/jobs/1')
      expect(prompts[1]).not.toContain('https://example.com/jobs/3')
      expect(runs()).toHaveLength(1)
      const logs = readdirSync(join(box.home, 'logs'))
      const log = readFileSync(join(box.home, 'logs', logs[0]!), 'utf8')
      expect(log.match(/prompt: /g)).toHaveLength(2)
    })

    test('a failing find session starts no apply session and records its error', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      seed()
      const { prompts, runHost } = recording([3])
      expect(await runScheduleRun(runOptions(runHost).options)).toBe(1)
      expect(prompts).toHaveLength(1)
      expect(runs()[0]).toMatchObject({ exit_code: 3, error: 'the agent host exited with code 3' })
    })

    test('a failing apply session is the run\'s error', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      seed()
      const { prompts, runHost } = recording([0, 4])
      expect(await runScheduleRun(runOptions(runHost).options)).toBe(1)
      expect(prompts).toHaveLength(2)
      expect(runs()[0]).toMatchObject({ exit_code: 4, error: 'the agent host exited with code 4' })
    })

    test('no open applications starts no apply session', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      const { prompts, runHost } = recording()
      const { options, out } = runOptions(runHost)
      expect(await runScheduleRun(options)).toBe(0)
      expect(prompts).toHaveLength(1)
      expect(out).toContain(NO_OPEN_APPLICATIONS)
      expect(runs()[0]).toMatchObject({ exit_code: 0, error: null })
    })

    test('find_only mode starts one session even with open applications', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'find_only' })
      seed()
      const { prompts, runHost } = recording()
      expect(await runScheduleRun(runOptions(runHost).options)).toBe(0)
      expect(prompts).toHaveLength(1)
      expect(prompts[0]).toContain('mode: find_only')
    })

    test('the apply session names at most [apply] max_per_run applications', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      const stored = readStoredPermissions(permissionsPath(box.home))
      writePermissions({ ...stored.permissions, apply: { ...stored.permissions.apply, max_per_run: 1 } }, stored.revision,
        permissionsPath(box.home))
      seed()
      const { prompts, runHost } = recording()
      expect(await runScheduleRun(runOptions(runHost).options)).toBe(0)
      expect(ids(prompts[1]!)).toHaveLength(1)
    })

    test('a saved row the apply skill held is left out of the apply session; a pending one with the marker is kept', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      const { saved, pending } = seed()
      const db = openDb(dbPath(box.home))
      const posting = (n: number) => upsertPosting(db, {
        source: 'agent', url: `https://example.com/jobs/${n}`, title: `Engineer ${n}`, company: 'Acme',
      })
      const held = createApplication(db, {
        postingId: posting(4).id, note: `${HELD_NOTE_MARKER} requires US-person status; work_authorization is blank.`,
      })
      const heldAgain = createApplication(db, { postingId: posting(5).id, note: `Seen twice. ${HELD_NOTE_MARKER} no sponsorship.` })
      const pendingNoted = createApplication(db, {
        postingId: posting(6).id, status: 'pending', pendingReason: 'Enter the code.', note: `${HELD_NOTE_MARKER} earlier`,
      })
      db.close()
      const { prompts, runHost } = recording()
      expect(await runScheduleRun(runOptions(runHost).options)).toBe(0)
      expect(ids(prompts[1]!)).toEqual([saved.id, pending.id, pendingNoted.id].sort())
      expect(ids(prompts[1]!)).not.toContain(held.id)
      expect(ids(prompts[1]!)).not.toContain(heldAgain.id)
    })

    test('held rows do not count against [apply] max_per_run', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      const stored = readStoredPermissions(permissionsPath(box.home))
      writePermissions({ ...stored.permissions, apply: { ...stored.permissions.apply, max_per_run: 1 } }, stored.revision,
        permissionsPath(box.home))
      const { saved } = seed()
      const db = openDb(dbPath(box.home))
      const posting = upsertPosting(db, { source: 'agent', url: 'https://example.com/jobs/9', title: 'Engineer 9', company: 'Acme' })
      createApplication(db, { postingId: posting.id, note: `${HELD_NOTE_MARKER} held.` })
      db.prepare('UPDATE applications SET updated_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', saved.id)
      db.prepare("UPDATE applications SET updated_at = ? WHERE status = 'pending'").run('1999-01-01T00:00:00.000Z')
      db.close()
      const { prompts, runHost } = recording()
      expect(await runScheduleRun(runOptions(runHost).options)).toBe(0)
      expect(ids(prompts[1]!)).toEqual([saved.id])
    })

    test('a malformed permissions.toml after find finishes the run with that error and no apply session', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      seed()
      const prompts: string[] = []
      const runHost: HostRunner = async (argv) => {
        prompts.push(argv.at(-1)!)
        writeFileSync(permissionsPath(box.home), '[apply\nmax_per_run = ')
        return { exitCode: 0, timedOut: false, output: '', stdout: '' }
      }
      const { options, err } = runOptions(runHost)
      expect(await runScheduleRun(options)).toBe(1)
      expect(prompts).toHaveLength(1)
      const [row] = runs()
      expect(row!.finished_at).not.toBeNull()
      expect(row!.exit_code).toBeNull()
      expect(row!.error).toStartWith('could not prepare the apply session: ')
      expect(err.at(-1)).toContain('could not prepare the apply session')
    })

    const clock = () => {
      const start = new Date('2026-06-01T09:00:00.000Z').getTime()
      let elapsed = 0
      return { now: () => new Date(start + elapsed), advance: (ms: number) => { elapsed += ms } }
    }

    test('the apply session gets only the time left of the run\'s timeout after find', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      seed()
      const { now, advance } = clock()
      const budgets: number[] = []
      const runHost: HostRunner = async (_argv, options) => {
        budgets.push(options.timeoutMs)
        advance(30 * 60 * 1000)
        return { exitCode: 0, timedOut: false, output: '', stdout: '' }
      }
      const { options } = runOptions(runHost, { now, timeoutMs: 45 * 60 * 1000 })
      expect(await runScheduleRun(options)).toBe(0)
      expect(budgets).toEqual([45 * 60 * 1000, 15 * 60 * 1000])
    })

    test('no time left after find skips the apply session with a timeout error', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      seed()
      const { now, advance } = clock()
      let calls = 0
      const runHost: HostRunner = async () => {
        calls++
        advance(45 * 60 * 1000)
        return { exitCode: 0, timedOut: false, output: '', stdout: '' }
      }
      const { options } = runOptions(runHost, { now, timeoutMs: 45 * 60 * 1000 })
      expect(await runScheduleRun(options)).toBe(1)
      expect(calls).toBe(1)
      expect(runs()[0]).toMatchObject({ exit_code: 0, error: 'timed out after 45 min before the apply session could start' })
    })

    const dryRun = async () => {
      const { options, out } = runOptions(async () => {
        throw new Error('must not run')
      }, { dryRun: true })
      expect(await runScheduleRun(options)).toBe(0)
      return out.filter((line) => line.startsWith('claude -p ') || line === NO_OPEN_APPLICATIONS)
    }

    test('--dry-run prints the find command, then the apply command naming exactly the open applications', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      const { saved, pending, applied } = seed()
      const lines = await dryRun()
      expect(lines).toHaveLength(2)
      expect(lines[0]).toStartWith('claude -p "Job Duck scheduled run, mode: find_only')
      expect(lines[1]).toStartWith('claude -p "Job Duck scheduled run, mode: apply')
      expect(ids(lines[1]!)).toEqual([saved.id, pending.id].sort())
      expect(ids(lines[1]!)).not.toContain(applied.id)
      expect(runs()).toHaveLength(0)
    })

    test('--dry-run honours [apply] max_per_run', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      const stored = readStoredPermissions(permissionsPath(box.home))
      writePermissions({ ...stored.permissions, apply: { ...stored.permissions.apply, max_per_run: 1 } }, stored.revision,
        permissionsPath(box.home))
      seed()
      const lines = await dryRun()
      expect(ids(lines[1]!)).toHaveLength(1)
    })

    test('--dry-run with no open applications prints NO_OPEN_APPLICATIONS instead of an apply command', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      const lines = await dryRun()
      expect(lines).toHaveLength(2)
      expect(lines[0]).toStartWith('claude -p "Job Duck scheduled run, mode: find_only')
      expect(lines[1]).toBe(NO_OPEN_APPLICATIONS)
      expect(existsSync(dbPath(box.home))).toBe(false)
    })

    test('--dry-run names a read error of the open applications instead of NO_OPEN_APPLICATIONS', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      openDb(dbPath(box.home)).close()
      const { options, out } = runOptions(async () => {
        throw new Error('must not run')
      }, { dryRun: true })
      expect(await runScheduleRun(options)).toBe(0)
      expect(out).not.toContain(NO_OPEN_APPLICATIONS)
      const line = out.find((entry) => entry.startsWith(OPEN_APPLICATIONS_UNREADABLE))
      expect(line).toMatch(new RegExp(`^${OPEN_APPLICATIONS_UNREADABLE}: .*no such table`))
    })

    test('applyPrompt lists each id with its URL', () => {
      const prompt = applyPrompt([
        { id: 7, url: 'https://a.example/1', company: 'Acme', title: 'Engineer' },
        { id: 9, url: 'https://b.example/2', company: 'Globex', title: 'Analyst' },
      ])
      expect(prompt).toContain('#7 https://a.example/1; #9 https://b.example/2')
    })

    test('applyPrompt names the company and title of an application with no URL', () => {
      const prompt = applyPrompt([{ id: 4, url: null, company: 'Initech', title: 'Designer' }])
      expect(prompt).toContain('#4 Initech, Designer (no URL)')
      expect(prompt).not.toContain('null')
    })
  })

  test('a run in flight for less than 2 hours refuses a second one; an older one is closed as abandoned', async () => {
    setSchedule({ enabled: true, host: 'claude' })
    const db = migratedDb(box.home)
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString()
    db.prepare("INSERT INTO scheduled_runs (started_at, mode, host) VALUES (?, 'find_only', 'claude')").run(tenMinutesAgo)
    db.close()
    let called = 0
    const host: HostRunner = async () => {
      called++
      return { exitCode: 0, timedOut: false, output: '', stdout: '' }
    }
    const { options, err } = runOptions(host)
    expect(await runScheduleRun(options)).toBe(1)
    expect(called).toBe(0)
    expect(err[0]).toContain('is still going')
    expect(runs()).toHaveLength(1)

    const later = new Date(Date.now() + 3 * 60 * 60 * 1000)
    expect(await runScheduleRun({ ...options, now: () => later })).toBe(0)
    expect(called).toBe(1)
    const [old, fresh] = runs()
    expect(old).toMatchObject({ error: ABANDONED_ERROR, exit_code: null })
    expect(old!.finished_at).not.toBeNull()
    expect(fresh).toMatchObject({ exit_code: 0, error: null })
  })

  test('a host that cannot start leaves exit_code null and the error set', async () => {
    setSchedule({ enabled: true, host: 'gemini' })
    const { options } = runOptions(async () => {
      throw new Error('gemini is not on PATH')
    })
    expect(await runScheduleRun(options)).toBe(1)
    const [row] = runs()
    expect(row).toMatchObject({ host: 'gemini', exit_code: null, error: 'could not start gemini: gemini is not on PATH' })
    expect(row!.finished_at).not.toBeNull()
  })

  test('a timeout and a non-zero exit are recorded as errors', async () => {
    setSchedule({ enabled: true, host: 'claude' })
    const timedOut = runOptions(async () => ({ exitCode: 143, timedOut: true, output: '', stdout: '' }), { timeoutMs: 45 * 60 * 1000 })
    expect(await runScheduleRun(timedOut.options)).toBe(1)
    const failed = runOptions(async () => ({ exitCode: 2, timedOut: false, output: '', stdout: '' }))
    expect(await runScheduleRun(failed.options)).toBe(1)
    const [first, second] = runs()
    expect(first).toMatchObject({ exit_code: 143, error: 'timed out after 45 min and was stopped' })
    expect(second).toMatchObject({ exit_code: 2, error: 'the agent host exited with code 2' })
  })

  describe('sign-in', () => {
    test('a find session whose output reads signed out fails the run with the host\'s fix', async () => {
      setSchedule({ enabled: true, host: 'claude' })
      const signedOut = 'Not logged in · Please run /login'
      const { options } = runOptions(async () => ({ exitCode: 1, timedOut: false, output: signedOut, stdout: '', stderr: signedOut }))
      expect(await runScheduleRun(options)).toBe(1)
      expect(runs()[0]).toMatchObject({ exit_code: 1, error: signedOutError(CLAUDE_SIGN_IN_FIX) })
      expect(runs()[0]!.error).toBe('the agent host is signed out: Run claude auth login in a terminal, then try again.')
    })

    test('a plain-text find session printing the signed-out error to stdout and exiting 1 records the signed-out error', async () => {
      setSchedule({ enabled: true, host: 'claude' })
      const signedOut = 'Not logged in · Please run /login'
      const { options } = runOptions(async () => ({ exitCode: 1, timedOut: false, output: signedOut, stdout: signedOut, stderr: '' }))
      expect(await runScheduleRun(options)).toBe(1)
      expect(runs()[0]).toMatchObject({ exit_code: 1, error: signedOutError(CLAUDE_SIGN_IN_FIX) })
    })

    test('a plain-text session replying with a signed-out phrase and exiting 0 records no sign-in error', async () => {
      setSchedule({ enabled: true, host: 'claude' })
      const reply = 'The posting page said: Not logged in · Please run /login'
      const { options } = runOptions(async () => ({ exitCode: 0, timedOut: false, output: reply, stdout: reply, stderr: '' }))
      expect(await runScheduleRun(options)).toBe(0)
      expect(runs()[0]).toMatchObject({ exit_code: 0, error: null })
    })

    test('a session quoting a signed-out phrase in a tool message and exiting 0 records no sign-in error', async () => {
      setSchedule({ enabled: true, host: 'claude' })
      const stdout = [
        JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'Not logged in · Please run /login' }] } }),
        JSON.stringify({ type: 'result', is_error: false, result: 'done' }),
      ].join('\n')
      const { options, out } = runOptions(async () => ({ exitCode: 0, timedOut: false, output: stdout, stdout, stderr: '' }))
      expect(await runScheduleRun(options)).toBe(0)
      expect(runs()[0]).toMatchObject({ exit_code: 0, error: null })
      expect(out.join('\n')).not.toContain(signInEndingWarning(CLAUDE_SIGN_IN_FIX))
    })

    test('an expiring sign-in is shown and logged, and the run goes on', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply' })
      const db = migratedDb(box.home)
      createApplication(db, { postingId: upsertPosting(db, { source: 'agent', url: 'https://example.com/jobs/1', title: 'Engineer', company: 'Acme' }).id })
      db.close()
      const expiring = 'Your sign-in expires on 2026-12-24. Run claude auth login or claude setup-token to renew.'
      let calls = 0
      const { options, out } = runOptions(async () => {
        calls++
        return { exitCode: 0, timedOut: false, output: expiring, stdout: '', stderr: expiring }
      })
      expect(await runScheduleRun(options)).toBe(0)
      expect(calls).toBe(2)
      expect(out).toContain(signInEndingWarning(CLAUDE_SIGN_IN_FIX))
      expect(runs()[0]).toMatchObject({ exit_code: 0, error: null })
      const logs = readdirSync(join(box.home, 'logs'))
      expect(readFileSync(join(box.home, 'logs', logs[0]!), 'utf8')).toContain(signInEndingWarning(CLAUDE_SIGN_IN_FIX))
    })
  })

  describe('daily mail sort', () => {
    beforeEach(() => {
      const stored = readStoredPermissions(permissionsPath(box.home))
      writePermissions({
        ...stored.permissions,
        modules: { ...stored.permissions.modules, track: true },
        track: { ...stored.permissions.track, mail_account: TEST_MAIL_ACCOUNT },
      }, stored.revision, permissionsPath(box.home))
    })

    const MAIL_INIT = JSON.stringify({
      type: 'system', subtype: 'init',
      mcp_servers: [{ name: 'claude.ai Gmail', status: 'connected' }],
      tools: CLAUDE_GMAIL_CONNECTOR.tools.map((tool) => `mcp__claude_ai_Gmail__${tool}`),
    })
    const MAIL_RESULT = JSON.stringify({ type: 'result', result: `${RESULT_MARKER} {"applications":3,"rejections":1,"untouched":12}` })

    type Kind = 'find' | 'apply' | 'precheck' | 'sort'
    const kindOf = (argv: string[]): Kind => {
      const last = argv.at(-1)!
      if (last.startsWith('Job Duck scheduled run, mode: find_only')) return 'find'
      if (last.startsWith('Job Duck scheduled run, mode: apply')) return 'apply'
      return argv.includes(CLAUDE_FLAGS.allowedTools) ? 'sort' : 'precheck'
    }

    /** Plays a find or apply session with the given exit code, the precheck with a connected Gmail init and the sort with a result line. */
    function mailHost(sessionExit = 0, onCall: (kind: Kind, options: HostRunOptions) => void = () => undefined) {
      const kinds: Kind[] = []
      const runHost: HostRunner = async (argv, options) => {
        const kind = kindOf(argv)
        kinds.push(kind)
        onCall(kind, options)
        if (kind === 'precheck') {
          options.onLine?.(MAIL_INIT)
          return { exitCode: null, timedOut: false, stopped: true, output: MAIL_INIT, stdout: MAIL_INIT }
        }
        if (kind === 'sort') {
          recordReportedThreads(options.env.JOBDUCK_HOME, MAIL_RESULT)
          return { exitCode: 0, timedOut: false, output: MAIL_RESULT, stdout: MAIL_RESULT }
        }
        return { exitCode: sessionExit, timedOut: false, output: '', stdout: '' }
      }
      return { kinds, runHost }
    }

    const sorts = () => {
      const db = openDb(dbPath(box.home))
      const rows = db.prepare('SELECT * FROM mail_sorts ORDER BY id').all() as MailSort[]
      db.close()
      return rows
    }

    test('sort_mail on sorts mail after find with source schedule and writes one outcome line', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'find_only', sort_mail: true })
      const { kinds, runHost } = mailHost()
      const { options, out } = runOptions(runHost)
      expect(await runScheduleRun(options)).toBe(0)
      expect(kinds).toEqual(['find', 'precheck', 'sort'])
      expect(sorts()).toHaveLength(1)
      expect(sorts()[0]).toMatchObject({ source: 'schedule', host: 'claude', outcome: 'sorted', applications: 3, rejections: 1, untouched: 12 })
      const line = `mail sort #${sorts()[0]!.id}: sorted 3 applications, 1 rejection, 12 untouched`
      expect(out).toContain(line)
      const logs = readdirSync(join(box.home, 'logs'))
      expect(readFileSync(join(box.home, 'logs', logs[0]!), 'utf8')).toContain(line)
      expect(runs()[0]).toMatchObject({ exit_code: 0, error: null })
    })

    test('in apply mode the sort follows the apply session', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply', sort_mail: true })
      const db = migratedDb(box.home)
      createApplication(db, { postingId: upsertPosting(db, { source: 'agent', url: 'https://example.com/jobs/1', title: 'Engineer', company: 'Acme' }).id })
      db.close()
      const { kinds, runHost } = mailHost()
      expect(await runScheduleRun(runOptions(runHost).options)).toBe(0)
      expect(kinds).toEqual(['find', 'apply', 'precheck', 'sort'])
    })

    test('the sort runs after a failed find and never changes the run\'s exit code or error', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'apply', sort_mail: true })
      const { kinds, runHost } = mailHost(2)
      expect(await runScheduleRun(runOptions(runHost).options)).toBe(1)
      expect(kinds).toEqual(['find', 'precheck', 'sort'])
      expect(runs()[0]).toMatchObject({ exit_code: 2, error: 'the agent host exited with code 2' })
    })

    test('with no Applications mail account the sort is refused before any host starts and the run stays successful', async () => {
      setSchedule({ enabled: true, host: 'claude', mode: 'find_only', sort_mail: true })
      const stored = readStoredPermissions(permissionsPath(box.home))
      writePermissions({ ...stored.permissions, track: { ...stored.permissions.track, mail_account: '' } }, stored.revision,
        permissionsPath(box.home))
      const { kinds, runHost } = mailHost()
      const { options, out } = runOptions(runHost)
      expect(await runScheduleRun(options)).toBe(0)
      expect(kinds).toEqual(['find'])
      expect(sorts()).toHaveLength(0)
      expect(out).toContain(`mail sort: could not run: ${MAIL_ACCOUNT_NOT_SET_ERROR}`)
      expect(runs()[0]).toMatchObject({ exit_code: 0, error: null })
    })

    test('a failing sort leaves a successful run successful', async () => {
      setSchedule({ enabled: true, host: 'claude', sort_mail: true })
      const runHost: HostRunner = async (argv) => {
        if (kindOf(argv) === 'find') return { exitCode: 0, timedOut: false, output: '', stdout: '' }
        throw new Error('claude is not on PATH')
      }
      const { options, out } = runOptions(runHost)
      expect(await runScheduleRun(options)).toBe(0)
      expect(runs()[0]).toMatchObject({ exit_code: 0, error: null })
      expect(sorts()[0]).toMatchObject({ outcome: 'failed', error: 'could not start claude: claude is not on PATH' })
      expect(out.some((line) => line.startsWith(`mail sort #${sorts()[0]!.id}: failed: could not start claude`))).toBe(true)
    })

    test('the sort gets the run\'s remaining time, at most SORT_MAIL_TIMEOUT_MS, and none when no time is left', async () => {
      setSchedule({ enabled: true, host: 'claude', sort_mail: true })
      const start = Date.now()
      let elapsed = 0
      const budgets: Partial<Record<Kind, number>> = {}
      const { runHost } = mailHost(0, (kind, options) => {
        budgets[kind] = options.timeoutMs
        if (kind === 'find') elapsed += 40 * 60 * 1000
      })
      const { options } = runOptions(runHost, { now: () => new Date(start + elapsed), timeoutMs: 45 * 60 * 1000 })
      expect(await runScheduleRun(options)).toBe(0)
      expect(budgets).toEqual({ find: 45 * 60 * 1000, precheck: MAIL_PRECHECK_TIMEOUT_MS, sort: 5 * 60 * 1000 })

      const roomy = mailHost()
      await runScheduleRun(runOptions(async (argv, runOptions_) => {
        if (kindOf(argv) === 'sort') budgets.sort = runOptions_.timeoutMs
        return roomy.runHost(argv, runOptions_)
      }, { timeoutMs: 3 * 60 * 60 * 1000 }).options)
      expect(budgets.sort).toBe(SORT_MAIL_TIMEOUT_MS)

      elapsed = 0
      const late = mailHost(0, (kind) => {
        if (kind === 'find') elapsed += 45 * 60 * 1000
      })
      const lateRun = runOptions(late.runHost, { now: () => new Date(start + elapsed), timeoutMs: 45 * 60 * 1000 })
      expect(await runScheduleRun(lateRun.options)).toBe(0)
      expect(late.kinds).toEqual(['find'])
      expect(lateRun.out).toContain(NO_TIME_FOR_MAIL_SORT)
    })

    test('sort_mail off spawns nothing after the sessions', async () => {
      setSchedule({ enabled: true, host: 'claude', sort_mail: false })
      const { kinds, runHost } = mailHost()
      expect(await runScheduleRun(runOptions(runHost).options)).toBe(0)
      expect(kinds).toEqual(['find'])
      expect(sorts()).toEqual([])
    })
  })

  test('a run while [schedule] is off records nothing and starts nothing', async () => {
    let called = false
    const { options, out } = runOptions(async () => {
      called = true
      return { exitCode: 0, timedOut: false, output: '', stdout: '' }
    })
    expect(await runScheduleRun(options)).toBe(0)
    expect(called).toBe(false)
    expect(out[0]).toContain('[schedule] enabled = false')
    expect(existsSync(dbPath(box.home))).toBe(false)
  })

  test('--dry-run prints the host command and records nothing', async () => {
    setSchedule({ enabled: true, host: 'claude' })
    const { options, out } = runOptions(async () => {
      throw new Error('must not run')
    }, { dryRun: true })
    expect(await runScheduleRun(options)).toBe(0)
    expect(out.some((line) => line.startsWith('claude -p "Job Duck scheduled run, mode: find_only'))).toBe(true)
    expect(existsSync(dbPath(box.home))).toBe(false)
  })

  test('postedWithinDays is at least 1 and at most the default window', () => {
    const now = new Date('2026-11-17T08:00:00.000Z')
    expect(postedWithinDays(null, now)).toBe(MAX_WINDOW_DAYS)
    expect(postedWithinDays('2026-11-17T07:00:00.000Z', now)).toBe(1)
    expect(postedWithinDays('2026-11-15T07:00:00.000Z', now)).toBe(3)
    expect(postedWithinDays('2026-10-01T07:00:00.000Z', now)).toBe(MAX_WINDOW_DAYS)
  })
})

test('no host command or prompt carries a permission-bypass flag', () => {
  const now = new Date()
  const prompts = [schedulePrompt('find_only', null, now), applyPrompt([{ id: 1, url: 'https://example.com/jobs/1', company: 'Acme', title: 'Engineer' }])]
  for (const id of HOST_IDS) {
    for (const prompt of prompts) {
      const { argv } = adapterById(id).headless.command({ prompt })
      expect(argv).toHaveLength(3)
      for (const arg of argv.slice(0, -1)) expect(arg).not.toMatch(BYPASS)
    }
  }
  expect(adapterById('claude').headless.command({ prompt: 'x' }).argv).toEqual(['claude', '-p', 'x'])
  expect(adapterById('codex').headless.command({ prompt: 'x' }).argv).toEqual(['codex', 'exec', 'x'])
  expect(adapterById('gemini').headless.command({ prompt: 'x' }).argv).toEqual(['gemini', '-p', 'x'])
})

test('jobduckProgram is the binary alone, or bun plus the script when run from source', () => {
  expect(jobduckProgram('/opt/jobduck/bin/jobduck', '/$bunfs/root/jobduck')).toEqual(['/opt/jobduck/bin/jobduck'])
  expect(jobduckProgram('/opt/bun/bin/bun', '/src/jobduck/src/cli/index.ts')).toEqual(['/opt/bun/bin/bun', '/src/jobduck/src/cli/index.ts'])
})

describe('dashboard', () => {
  const get = (path: string) => {
    const db = migratedDb(box.home)
    try {
      return handleApi({ db, home: box.home, workspace: box.workspace }, { method: 'GET', path, query: new URLSearchParams(), body: undefined })
    } finally {
      db.close()
    }
  }

  test('GET /api/schedule returns the settings and the last run, null before the first', () => {
    setSchedule({ enabled: true, time: '07:00', host: 'gemini' })
    expect(get('/api/schedule')).toEqual({
      status: 200,
      body: { settings: { enabled: true, time: '07:00', mode: 'find_only', sort_mail: false, host: 'gemini', host_set: true }, last_run: null },
    })
    const db = migratedDb(box.home)
    db.prepare(`INSERT INTO scheduled_runs (started_at, finished_at, mode, host, exit_code, found, applied, pending, error)
      VALUES ('2026-11-16T08:00:00.000Z', '2026-11-16T08:30:00.000Z', 'apply', 'gemini', 1, 2, 1, 3, 'boom')`).run()
    db.prepare(`INSERT INTO scheduled_runs (started_at, finished_at, mode, host, exit_code, found, applied, pending)
      VALUES ('2026-11-17T08:00:00.000Z', '2026-11-17T08:30:00.000Z', 'find_only', 'gemini', 0, 5, 0, 0)`).run()
    db.close()
    const { body } = get('/api/schedule') as { body: { last_run: ScheduledRun } }
    expect(body.last_run).toMatchObject({ started_at: '2026-11-17T08:00:00.000Z', found: 5, applied: 0, pending: 0, error: null })
    expect(get('/api/schedule').status).toBe(200)
    const db2 = migratedDb(box.home)
    expect(handleApi({ db: db2, home: box.home }, { method: 'POST', path: '/api/schedule', query: new URLSearchParams(), body: {} }).status).toBe(405)
    db2.close()
  })

  test('the card shows the counts, the time and the error, and hides with no run while off', () => {
    const run: ScheduledRun = {
      id: 1, started_at: '2026-11-17T08:00:00.000Z', finished_at: '2026-11-17T08:20:00.000Z', mode: 'apply', host: 'claude',
      exit_code: 1, found: 2, applied: 1, pending: 3, error: 'boom',
    }
    const settings = { enabled: true, time: '08:00', mode: 'apply' as const, host: 'claude', host_set: true }
    expect(showScheduleCard(null)).toBe(false)
    expect(showScheduleCard({ settings: { ...settings, enabled: false }, last_run: null })).toBe(false)
    expect(showScheduleCard({ settings, last_run: null })).toBe(true)
    expect(cardCounts(run)).toEqual([{ label: 'Found', value: 2 }, { label: 'Applied', value: 1 }, { label: 'Pending', value: 3 }])
    expect(runTimeLine(run)).toBe(`${new Date(run.started_at).toLocaleString()} · Apply with Claude Code`)
    expect(runTimeLine({ ...run, finished_at: null })).toStartWith('Running since ')
    expect(scheduleLine({ settings, last_run: run })).toBe('Runs Daily At 08:00')
  })

  test('Settings offers enabled, time, mode and host under Agent And Scheduled Runs, the hosts from the registry', () => {
    const group = withAgentChoices(SETTINGS_GROUPS.find((candidate) => candidate.title === 'Agent And Scheduled Runs')!, HOST_DIRECTORY.hosts, {})
    expect(group.fields.map((field) => field.key).slice(0, 4)).toEqual(['schedule.enabled', 'schedule.time', 'schedule.mode', 'schedule.host'])
    expect(group.fields.find((field) => field.key === 'schedule.host')!.options!.map(([value]) => value)).toEqual([...HOST_IDS])
  })
})
