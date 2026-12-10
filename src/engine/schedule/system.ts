import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { PRIVATE_DIR_MODE, PRIVATE_FILE_MODE } from '../common/paths'
import { COMMAND_NOT_FOUND_EXIT_CODE } from './jobs'

/**
 * The real machine behind `jobduck schedule`: a synchronous exec for the OS scheduler commands, a small file system
 * and the agent host runner. Commands take these as injectable dependencies; tests always pass fakes.
 */

export interface ExecResult {
  code: number
  stdout: string
  stderr: string
}

export type Exec = (argv: string[], options?: { input?: string }) => ExecResult

export interface ScheduleFs {
  read(path: string): string | null
  write(path: string, content: string): void
  remove(path: string): void
}

export interface HostRunOptions {
  cwd: string
  env: Record<string, string | undefined>
  timeoutMs: number
  /** Where the run's output is appended; without one it stays in memory only. */
  logPath?: string
  stdin?: string
  /** Sees each stdout line as it arrives; 'stop' kills the process and marks the result stopped. */
  onLine?: (line: string) => 'stop' | void
  /** Aborting it kills the process the way the timeout does and marks the result aborted. */
  signal?: AbortSignal
}

export interface HostRunResult {
  exitCode: number | null
  timedOut: boolean
  /** True when onLine asked to stop the run. */
  stopped?: boolean
  /** True when the signal aborted the run. */
  aborted?: boolean
  /** Everything the run printed, stdout and stderr in the order they arrived. */
  output: string
  stdout: string
}

/** Runs the agent host headless; throws when it cannot start (not on PATH, not executable). */
export type HostRunner = (argv: string[], options: HostRunOptions) => Promise<HostRunResult>

export const systemExec: Exec = (argv, options = {}) => {
  try {
    const result = Bun.spawnSync(argv, {
      stdin: options.input === undefined ? 'ignore' : Buffer.from(options.input),
      stdout: 'pipe',
      stderr: 'pipe',
    })
    return { code: result.exitCode ?? 1, stdout: result.stdout.toString(), stderr: result.stderr.toString() }
  } catch (error) {
    return { code: COMMAND_NOT_FOUND_EXIT_CODE, stdout: '', stderr: error instanceof Error ? error.message : String(error) }
  }
}

export const systemFs: ScheduleFs = {
  read: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
  write: (path, content) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, content, { mode: PRIVATE_FILE_MODE })
    chmodSync(path, PRIVATE_FILE_MODE)
  },
  remove: (path) => rmSync(path, { force: true }),
}

/** PATH from an environment, matched case-insensitively: Windows spells it `Path`. */
export function pathOf(env: Record<string, string | undefined>): string {
  return env.PATH ?? Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? ''
}

type Chunk = (text: string) => void

async function readStream(stream: ReadableStream<Uint8Array>, onChunk: Chunk): Promise<void> {
  const decoder = new TextDecoder()
  for await (const bytes of stream) onChunk(decoder.decode(bytes, { stream: true }))
  const rest = decoder.decode()
  if (rest !== '') onChunk(rest)
}

/** Feeds complete lines to onLine, keeping a partial last line until the next chunk or the end. */
function lineSplitter(onLine: (line: string) => void): { push: Chunk; end(): void } {
  let pending = ''
  return {
    push: (text) => {
      const lines = (pending + text).split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) onLine(line.replace(/\r$/, ''))
    },
    end: () => {
      if (pending !== '') onLine(pending)
      pending = ''
    },
  }
}

export const spawnHost: HostRunner = async (argv, options) => {
  const [command, ...args] = argv
  const binary = command === undefined ? null : Bun.which(command, { PATH: pathOf(options.env) })
  if (binary === null) throw new Error(`${command ?? '(no command)'} is not on PATH`)
  const { logPath } = options
  if (logPath !== undefined) mkdirSync(dirname(logPath), { recursive: true, mode: PRIVATE_DIR_MODE })
  const proc = Bun.spawn([binary, ...args], {
    cwd: options.cwd,
    env: options.env,
    stdin: options.stdin === undefined ? 'ignore' : Buffer.from(options.stdin),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  let timedOut = false
  let stopped = false
  let aborted = false
  let output = ''
  let stdout = ''
  const record = (text: string) => {
    output += text
    if (logPath !== undefined) appendFileSync(logPath, text, { mode: PRIVATE_FILE_MODE })
  }
  const lines = lineSplitter((line) => {
    if (stopped || options.onLine?.(line) !== 'stop') return
    stopped = true
    proc.kill()
  })
  const timer = setTimeout(() => {
    timedOut = true
    proc.kill()
  }, options.timeoutMs)
  const { signal } = options
  const abort = () => {
    aborted = true
    proc.kill()
  }
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  try {
    await Promise.all([
      readStream(proc.stdout, (text) => {
        stdout += text
        record(text)
        lines.push(text)
      }).then(() => lines.end()),
      readStream(proc.stderr, record),
    ])
    const code = await proc.exited
    return { exitCode: proc.signalCode ? null : code, timedOut, stopped, aborted, output, stdout }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
