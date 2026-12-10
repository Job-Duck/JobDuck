import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { onPath } from '../../adapters/common/path-lookup'
import { TOOL_SERVER_NAME, mcpServer } from '../../adapters/common/tool-server'
import { streamedCommand } from '../../adapters/headless'
import type { HostAdapter, SessionFiles } from '../../adapters/host-adapter'
import { allAdapters, chatAdapter } from '../../adapters/registry'
import type { SessionHost } from '../../dashboard/agent'
import {
  DASHBOARD_HOST, DASHBOARD_VIEWS, DEFAULT_PORT, MAX_PORT, type Dashboard, type DashboardView, openBrowser, pageUrl, startDashboard,
} from '../../dashboard/server'
import { BINARY_NAME_ENV, type BinaryIdentity, binaryIdentity } from '../../engine/common/binary'
import type { Env } from '../../engine/common/deps'
import { errorMessage } from '../../engine/common/errors'
import { writePrivateFile } from '../../engine/common/files'
import {
  NoHomeError, PRIVATE_DIR_MODE, dashboardStatePath, discoverHome, jobduckHome, permissionsPath, resolveWorkspace,
} from '../../engine/common/paths'
import { MS_PER_SECOND } from '../../engine/common/time'
import { readStoredPermissions } from '../../engine/permissions/permissions'
import { DASHBOARD_RUN_SOURCE, RUN_SOURCE_ENV } from '../../engine/db/fact-drafts'

export interface DashboardRecord {
  pid: number
  port: number
  url: string
  workspace: string
}

export type Spawner = (command: string, args: string[], env: NodeJS.ProcessEnv) => { pid?: number }
export type Stopper = (record: DashboardRecord) => void | Promise<void>

export interface BackgroundOptions {
  home?: string
  binary?: BinaryIdentity
  workspace?: string
  view?: DashboardView
  port?: number
  open?: boolean
  openBrowser?: (url: string) => void
  spawn?: Spawner
  stopDashboard?: Stopper
  timeoutMs?: number
  out?: (line: string) => void
}

export interface DashboardCommandOptions {
  port?: string | number
  binary?: BinaryIdentity
  open?: boolean
  printUrl?: boolean
  view?: string
  home?: string
  workspace?: string
  background?: boolean
  openBrowser?: (url: string) => void
  spawn?: Spawner
  stopDashboard?: Stopper
  stop?: Promise<void>
  out?: (line: string) => void
  err?: (line: string) => void
}

export interface SessionHostOptions extends Pick<Env, 'pathEnv'> {
  home: string
  workspace: string
  /** The [schedule] host, the user's agent; unset or a host that cannot chat falls back to the first that can. */
  hostId?: string
  adapters?: readonly HostAdapter[]
  command?: string[]
  userHome?: string
  platform?: NodeJS.Platform
  sessionFiles?: SessionFiles
  env?: NodeJS.ProcessEnv
}

export function chatSessionHost(options: SessionHostOptions): SessionHost | undefined {
  const adapter = chatAdapter(options.hostId, options.adapters ?? allAdapters())
  const streamed = adapter?.headless.streamed
  const toolNames = adapter?.headless.toolNames
  if (!adapter || !streamed || !toolNames) return undefined
  const override = options.command?.length ? options.command : undefined
  const server = mcpServer({ home: options.home, workspace: options.workspace, dryRun: true })
  const toolServers = { [TOOL_SERVER_NAME]: { ...server, env: { ...server.env!, [RUN_SOURCE_ENV]: DASHBOARD_RUN_SOURCE } } }
  const parentEnv = options.env ?? process.env
  return {
    id: adapter.id,
    label: adapter.label,
    ...(adapter.modelChoices ? { models: adapter.modelChoices } : {}),
    ...(adapter.efforts ? { efforts: adapter.efforts } : {}),
    isAvailable: () => override !== undefined || onPath(streamed.binary, options.pathEnv),
    command: (turn) => {
      const built = streamedCommand(adapter, {
        prompt: turn.prompt,
        promptOnStdin: true,
        modelTier: turn.modelTier,
        ...(turn.model === undefined ? {} : { model: turn.model }),
        ...(turn.effort === undefined ? {} : { effort: turn.effort }),
        neverAsk: true,
        isolateSettings: true,
        toolServers,
        builtInTools: [],
        allowedTools: turn.tools.map((tool) => toolNames.toolServer(TOOL_SERVER_NAME, tool)),
        systemNote: turn.systemPrompt,
        ...(turn.sessionId === undefined ? {} : { resumeSessionId: turn.sessionId }),
      })
      if (!built.ok) throw new Error(`${adapter.label} does not support ${built.unsupported.join(', ')} for a chat turn`)
      const [binary, ...args] = built.command.argv
      return {
        argv: override ? [...override, ...args] : [binary!, ...args],
        stdin: built.command.stdin ?? '',
        env: streamed.childEnv ? streamed.childEnv(parentEnv) : { ...parentEnv },
      }
    },
    readLine: (line) => streamed.readLine(line, TOOL_SERVER_NAME),
    ...(adapter.resumeCommand
      ? { resumeCommand: (sessionId: string) => adapter.resumeCommand!(sessionId, options.workspace, options.platform ?? process.platform) }
      : {}),
    ...(adapter.listSessions
      ? {
        listSessions: (limit: number) => adapter.listSessions!(options.workspace, {
          limit, ...(options.userHome === undefined ? {} : { userHome: options.userHome }),
          ...(options.sessionFiles === undefined ? {} : { files: options.sessionFiles }),
        }),
      }
      : {}),
  }
}

const PROBE_MS = 1000
const START_MS = 5000
const POLL_MS = 100

function readRecord(home: string): DashboardRecord | null {
  const path = dashboardStatePath(home)
  if (!existsSync(path)) return null
  try {
    const record = JSON.parse(readFileSync(path, 'utf8')) as Partial<DashboardRecord>
    const valid = Number.isInteger(record.pid) && Number.isInteger(record.port) && typeof record.workspace === 'string'
      && record.url === `http://${DASHBOARD_HOST}:${record.port}`
    return valid ? record as DashboardRecord : null
  } catch {
    return null
  }
}

async function answers(url: string): Promise<boolean> {
  try {
    const res = await fetch(`${url}/api/summary`, { signal: AbortSignal.timeout(PROBE_MS) })
    return res.ok
  } catch {
    return false
  }
}

export async function liveDashboard(home: string, pid?: number): Promise<DashboardRecord | null> {
  const record = readRecord(home)
  if (!record || (pid !== undefined && record.pid !== pid)) return null
  return (await answers(record.url)) ? record : null
}

function writeRecord(home: string, dashboard: Dashboard, workspace: string): void {
  const path = dashboardStatePath(home)
  mkdirSync(dirname(path), { recursive: true, mode: PRIVATE_DIR_MODE })
  const record: DashboardRecord = { pid: process.pid, port: dashboard.port, url: dashboard.url, workspace }
  writePrivateFile(path, `${JSON.stringify(record, null, 2)}\n`)
}

function removeRecord(home: string): void {
  if (readRecord(home)?.pid === process.pid) rmSync(dashboardStatePath(home), { force: true })
}

export function selfCommand(): string[] {
  const script = process.argv[1]
  return script && /\.(ts|js)$/.test(script) ? [process.execPath, script] : [process.execPath]
}

const spawnDetached: Spawner = (command, args, env) => {
  const child = spawn(command, args, { detached: true, stdio: 'ignore', env })
  child.on('error', () => undefined)
  child.unref()
  return { pid: child.pid }
}

const terminate: Stopper = (record) => {
  process.kill(record.pid, 'SIGTERM')
}

async function replaceDashboard(record: DashboardRecord, stop: Stopper, timeoutMs: number): Promise<void> {
  await Promise.resolve().then(() => stop(record)).catch(() => undefined)
  const deadline = Date.now() + timeoutMs
  while (await answers(record.url)) {
    if (Date.now() >= deadline) {
      throw new Error(`the dashboard at ${record.url} serves ${record.workspace} and did not stop; stop it and retry`)
    }
    await Bun.sleep(POLL_MS)
  }
}

async function spawnDashboard(
  home: string, binary: BinaryIdentity, args: string[], spawn: Spawner, timeoutMs: number,
): Promise<DashboardRecord> {
  const [command, ...script] = selfCommand()
  const env = { ...process.env, JOBDUCK_HOME: home, [BINARY_NAME_ENV]: binary.name }
  const { pid } = spawn(command!, [...script, 'dashboard', '--no-open', ...args], env)
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await Bun.sleep(POLL_MS)
    const started = await liveDashboard(home, pid)
    if (started) return started
  }
  throw new Error(`the dashboard did not start within ${timeoutMs / MS_PER_SECOND}s; run jobduck dashboard to see why`)
}

export async function launchDashboard(options: BackgroundOptions = {}): Promise<string> {
  const workspace = resolveWorkspace(options.workspace ?? process.cwd())
  const home = options.home ?? jobduckHome(workspace)
  const binary = options.binary ?? binaryIdentity()
  const timeoutMs = options.timeoutMs ?? START_MS
  const browse = options.openBrowser ?? ((url: string) => openBrowser(url))
  const show = (record: DashboardRecord) => {
    const page = pageUrl(record.url, options.view)
    if (options.open !== false) browse(page)
    return page
  }

  const running = await liveDashboard(home)
  if (running?.workspace === workspace) return show(running)
  if (running) {
    options.out?.(`Restarting the dashboard for ${workspace} (it was serving ${running.workspace}).`)
    await replaceDashboard(running, options.stopDashboard ?? terminate, timeoutMs)
  }

  const args = ['--workspace', workspace]
  if (options.port !== undefined) args.push('--port', String(options.port))
  return show(await spawnDashboard(home, binary, args, options.spawn ?? spawnDetached, timeoutMs))
}

export async function restartDashboard(
  home: string, options: { binary?: BinaryIdentity; spawn?: Spawner; stopDashboard?: Stopper; timeoutMs?: number } = {},
): Promise<DashboardRecord | null> {
  const binary = options.binary ?? binaryIdentity()
  const record = await liveDashboard(home)
  if (!record) return null
  const timeoutMs = options.timeoutMs ?? START_MS
  await replaceDashboard(record, options.stopDashboard ?? terminate, timeoutMs)
  const args = ['--workspace', record.workspace, '--port', String(record.port)]
  return spawnDashboard(home, binary, args, options.spawn ?? spawnDetached, timeoutMs)
}

function waitForSignal(): Promise<void> {
  return new Promise<void>((resolve) => {
    const stop = () => {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
      resolve()
    }
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
  })
}

const inUse = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code === 'EADDRINUSE'

export async function runDashboard(options: DashboardCommandOptions = {}): Promise<number> {
  const out = options.out ?? ((line: string) => console.log(line))
  const err = options.err ?? ((line: string) => console.error(line))
  const explicitPort = options.port !== undefined
  const raw = String(options.port ?? DEFAULT_PORT)
  const port = Number(raw)
  if (!/^\d+$/.test(raw) || port > MAX_PORT) {
    err(`invalid --port: ${options.port}`)
    return 1
  }
  if (options.view !== undefined && !(DASHBOARD_VIEWS as readonly string[]).includes(options.view)) {
    err(`invalid --view: ${options.view} (expected ${DASHBOARD_VIEWS.join(', ')})`)
    return 1
  }
  const view = options.view as DashboardView | undefined
  const workspace = resolveWorkspace(options.workspace ?? process.cwd())
  const home = options.home ?? discoverHome(workspace)
  if (home === undefined) {
    err(new NoHomeError(workspace).message)
    return 1
  }

  if (options.background) {
    try {
      const page = await launchDashboard({
        home, binary: options.binary, workspace, view, port: explicitPort ? port : undefined, open: options.open,
        openBrowser: options.openBrowser, spawn: options.spawn, stopDashboard: options.stopDashboard, out: err,
      })
      out(options.printUrl ? page : `Dashboard: ${page}`)
      return 0
    } catch (error) {
      err(errorMessage(error))
      return 1
    }
  }

  const agent = {
    host: () => chatSessionHost({ home, workspace, hostId: readStoredPermissions(permissionsPath(home)).permissions.schedule.host }),
  }
  const start = (listen: number) => startDashboard({ home, workspace, port: listen, open: options.open ?? true, view, out: err, agent })
  let dashboard: Dashboard
  try {
    dashboard = await start(port)
  } catch (error) {
    if (explicitPort || !inUse(error)) throw error
    dashboard = await start(0)
  }
  writeRecord(home, dashboard, workspace)
  const page = pageUrl(dashboard.url, view)
  out(options.printUrl ? page : `Dashboard: ${page}`)
  if (!options.printUrl) out('Press Ctrl+C to stop.')
  try {
    await (options.stop ?? waitForSignal())
  } finally {
    removeRecord(home)
    await dashboard.close()
  }
  return 0
}
