import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { BYTES_PER_KIB } from '../common/bytes'
import type { HostRunTrace } from '../common/host-directory'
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
  /** The tail of what the run printed, stdout and stderr in the order they arrived. */
  output: string
  stdout: string
  /** The tail of the run's stderr alone. */
  stderr?: string
}

export function hostRunTrace(result: HostRunResult): HostRunTrace {
  return { stdout: result.stdout, stderr: result.stderr ?? '', exitCode: result.exitCode }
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

/** The most of each text spawnHost keeps in memory; the log file still gets everything. */
const HOST_OUTPUT_TAIL_KIB = 256
export const HOST_OUTPUT_TAIL_BYTES = HOST_OUTPUT_TAIL_KIB * BYTES_PER_KIB

const NEWLINE = 0x0a
const UTF8_CONTINUATION_MASK = 0xc0
const UTF8_CONTINUATION_TAG = 0x80
const isUtf8Continuation = (byte: number) => (byte & UTF8_CONTINUATION_MASK) === UTF8_CONTINUATION_TAG

/** The last maxBytes of text, starting at a line boundary when one falls inside, else at a character boundary. */
function tailOf(text: string, maxBytes: number): string {
  const bytes = Buffer.from(text)
  if (bytes.length <= maxBytes) return text
  let start = bytes.length - maxBytes
  if (bytes[start - 1] !== NEWLINE) {
    const newline = bytes.indexOf(NEWLINE, start)
    if (newline !== -1 && newline + 1 < bytes.length) start = newline + 1
    else while (start < bytes.length && isUtf8Continuation(bytes[start]!)) start++
  }
  return bytes.subarray(start).toString()
}

/** Keeps the last maxBytes of what is pushed, trimming only once twice that has piled up. */
function tailBuffer(maxBytes: number): { push(text: string): void; text(): string } {
  let kept = ''
  let keptBytes = 0
  return {
    push: (text) => {
      kept += text
      keptBytes += Buffer.byteLength(text)
      if (keptBytes <= 2 * maxBytes) return
      kept = tailOf(kept, maxBytes)
      keptBytes = Buffer.byteLength(kept)
    },
    text: () => tailOf(kept, maxBytes),
  }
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
  const output = tailBuffer(HOST_OUTPUT_TAIL_BYTES)
  const stdout = tailBuffer(HOST_OUTPUT_TAIL_BYTES)
  const stderr = tailBuffer(HOST_OUTPUT_TAIL_BYTES)
  const record = (text: string) => {
    output.push(text)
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
        stdout.push(text)
        record(text)
        lines.push(text)
      }).then(() => lines.end()),
      readStream(proc.stderr, (text) => {
        stderr.push(text)
        record(text)
      }),
    ])
    const code = await proc.exited
    return {
      exitCode: proc.signalCode ? null : code, timedOut, stopped, aborted,
      output: output.text(), stdout: stdout.text(), stderr: stderr.text(),
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
