#!/usr/bin/env bun
import { Command, Option } from 'commander'
import { runDashboard } from './commands/dashboard'
import { DASHBOARD_VIEWS } from '../dashboard/server'
import { runDoctor } from './commands/doctor'
import { runInit } from './commands/init'
import { runMcp } from './commands/mcp'
import { runProfileExport, runProfileImport } from './commands/profile'
import { runScheduleInstall, runScheduleRemove, runScheduleRun, runScheduleStatus } from './commands/schedule'
import { CHANNELS, type Channel, runUpgrade } from './commands/upgrade'
import { runUninstall } from './commands/uninstall'
import { SCHEDULE_MODES } from '../engine/db/scheduled-runs'
import { FALLBACK_HOST_ID, HOST_DIRECTORY, HOST_IDS, allAdapters } from '../adapters/registry'
import { refreshInstalledFiles } from '../adapters/common/managed'
import { errorMessage } from '../engine/common/errors'
import { provideHostDirectory } from '../engine/common/host-directory'
import { PACKAGE_VERSION, jobduckHome } from '../engine/common/paths'
import { DEFAULT_TIMEOUT_MINUTES } from '../engine/schedule/run'
import { MS_PER_MINUTE } from '../engine/common/time'

provideHostDirectory(HOST_DIRECTORY)

const WORKSPACE_OPTION = '--workspace <dir>'

const program = new Command()
  .name('jobduck')
  .description('Agent-run job search: local store, profile, and host registration')
  .version(PACKAGE_VERSION)
  .hook('preAction', (_program, command) => {
    if (command.name() === 'upgrade' || command.name() === 'init') return
    try {
      refreshInstalledFiles(jobduckHome(command.opts().workspace), allAdapters())
    } catch {
      return
    }
  })

program
  .command('init')
  .description('Create the Job Duck home, apply migrations, and register Job Duck with your agent hosts')
  .option(WORKSPACE_OPTION, 'project directory for workspace-scoped host files', process.cwd())
  .option('--home <dir>', 'Job Duck home to use, relative to the workspace (default: JOBDUCK_HOME, else an existing home, else <workspace>/.jobduck in a dedicated folder)')
  .option('--hosts <list>', `comma-separated hosts (${HOST_IDS.join(',')}); default: detected`)
  .option('--dry-run', 'print the plan without writing anything')
  .option('--diff', 'also print a unified diff of every file the plan touches')
  .option('--yes', 'apply without asking')
  .option('--no-dashboard', 'do not open the setup wizard in your browser afterwards')
  .action(async (opts: { workspace: string; home?: string; hosts?: string; dryRun?: boolean; diff?: boolean; yes?: boolean; dashboard: boolean }) => {
    process.exitCode = await runInit({
      workspace: opts.workspace,
      home: opts.home,
      hosts: opts.hosts?.split(',').map((host) => host.trim()).filter(Boolean),
      dryRun: opts.dryRun,
      diff: opts.diff,
      yes: opts.yes,
      dashboard: opts.dashboard,
    })
  })

program
  .command('doctor')
  .description('Check the runtime, PATH, the Job Duck home, the database, config files, and host registration')
  .option('--json', 'print the report as JSON')
  .option(WORKSPACE_OPTION, 'project directory to check for workspace-scoped host files', process.cwd())
  .action((opts: { json?: boolean; workspace: string }) => {
    process.exitCode = runDoctor({ json: opts.json, workspace: opts.workspace })
  })

program
  .command('dashboard')
  .description('Serve the local dashboard (applications, profile, settings, setup wizard) on 127.0.0.1')
  .option('--port <n>', 'port to listen on (default 4848, or a free port when 4848 is taken; 0 picks a free port)')
  .option('--no-open', 'do not open a browser')
  .option('--print-url', 'print only the URL')
  .option('--view <name>', `open on a tab: ${DASHBOARD_VIEWS.join(', ')} (welcome is the setup wizard)`)
  .option(WORKSPACE_OPTION, 'Job Duck workspace whose inbox/ receives uploaded files', process.cwd())
  .option('--background', 'reuse the running dashboard or start one in the background, open the browser, and exit')
  .action(async (opts: { port?: string; open: boolean; printUrl?: boolean; view?: string; workspace: string; background?: boolean }) => {
    process.exitCode = await runDashboard({
      port: opts.port, open: opts.open, printUrl: opts.printUrl, view: opts.view, workspace: opts.workspace, background: opts.background,
    })
  })

const profile = program
  .command('profile')
  .description('Export or import the profile stored in the Job Duck database, as JSON')

profile
  .command('export')
  .description('Print every answered profile field as JSON, or write it to a file')
  .option('--out <file>', 'write the JSON to this file instead of stdout')
  .option(WORKSPACE_OPTION, 'Job Duck workspace whose profile to export', process.cwd())
  .action((opts: { out?: string; workspace: string }) => {
    process.exitCode = runProfileExport({ file: opts.out, workspace: opts.workspace })
  })

profile
  .command('import <file>')
  .description('Write the profile fields in a JSON file, validated against the profile schema; nothing is written if any is invalid')
  .option(WORKSPACE_OPTION, 'Job Duck workspace whose profile to import into', process.cwd())
  .action((file: string, opts: { workspace: string }) => {
    process.exitCode = runProfileImport({ file, workspace: opts.workspace })
  })

const schedule = program
  .command('schedule')
  .description('Run find (or apply) once a day through your OS scheduler, unattended, with your agent host')

const workspaceOption = (command: Command) =>
  command.option(WORKSPACE_OPTION, 'Job Duck workspace the scheduled run works in', process.cwd())

workspaceOption(schedule
  .command('install')
  .description('Add the daily OS job (launchd, systemd --user timer or crontab, Task Scheduler) and set [schedule] enabled = true')
  .option('--dry-run', 'print every file and command without writing or running anything')
  .option('--time <HH:MM>', 'local time of day to run (default: [schedule] time, else 08:00)')
  .addOption(new Option('--mode <mode>', 'find_only (default) or apply').choices(SCHEDULE_MODES))
  .addOption(new Option('--host <host>', `agent host to run (default: the first registered host, else ${FALLBACK_HOST_ID})`).choices(HOST_IDS)))
  .action(async (opts: { dryRun?: boolean; time?: string; mode?: string; host?: string; workspace: string }) => {
    process.exitCode = await runScheduleInstall(opts)
  })

workspaceOption(schedule
  .command('remove')
  .description('Delete the daily OS job and set [schedule] enabled = false')
  .option('--dry-run', 'print every file and command without writing or running anything'))
  .action(async (opts: { dryRun?: boolean; workspace: string }) => {
    process.exitCode = await runScheduleRemove(opts)
  })

workspaceOption(schedule
  .command('status')
  .description('Show whether the OS job is installed, the next run and the last run')
  .option('--dry-run', 'accepted for symmetry; status never writes anything')
  .option('--json', 'print the status as JSON'))
  .action(async (opts: { json?: boolean; workspace: string }) => {
    process.exitCode = await runScheduleStatus(opts)
  })

workspaceOption(schedule
  .command('run')
  .description('One scheduled run now: record it and start the agent host headless (the OS job calls this)')
  .option('--dry-run', 'print the host command without recording or running anything')
  .option('--timeout <minutes>', 'stop the agent host after this many minutes', String(DEFAULT_TIMEOUT_MINUTES)))
  .action(async (opts: { dryRun?: boolean; timeout: string; workspace: string }) => {
    const minutes = Number(opts.timeout)
    if (!Number.isFinite(minutes) || minutes <= 0) throw new Error('--timeout must be a positive number of minutes')
    process.exitCode = await runScheduleRun({ dryRun: opts.dryRun, workspace: opts.workspace, timeoutMs: minutes * MS_PER_MINUTE })
  })

program
  .command('mcp')
  .description('Run the Job Duck MCP server over stdio (started by your agent host)')
  .action(async () => {
    process.exitCode = await runMcp()
  })

program
  .command('upgrade [version]')
  .description('Replace this jobduck binary with the latest (or the given) GitHub release after verifying its SHA-256')
  .addOption(new Option('--channel <channel>', 'stable (releases from main), rc (release candidates) or dev (rolling build of dev); default: the channel of this binary; another channel installs as jobduck, jobduck-rc or jobduck-dev beside this one').choices(CHANNELS))
  .option('--branch <name>', 'install the build of a GitHub branch beside this binary as jobduck-<name>, each / as -')
  .option('--check', 'print the current and latest versions without downloading')
  .action(async (version: string | undefined, opts: { channel?: Channel; branch?: string; check?: boolean }) => {
    process.exitCode = await runUpgrade({ version, channel: opts.channel, branch: opts.branch, check: opts.check })
  })

program
  .command('uninstall')
  .description('Remove this branch or local build: its binary and its tool-server entry (never a store file)')
  .option(WORKSPACE_OPTION, 'Job Duck workspace whose host configs hold the tool-server entry', process.cwd())
  .action((opts: { workspace: string }) => {
    process.exitCode = runUninstall({ workspace: opts.workspace })
  })

program.parseAsync(process.argv).catch((error: unknown) => {
  console.error(errorMessage(error))
  process.exitCode = 1
})
