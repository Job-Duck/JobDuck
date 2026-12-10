import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, sandbox } from './helpers'
import { HOST_OUTPUT_TAIL_BYTES, spawnHost } from '../src/engine/schedule/system'

let box: Sandbox
beforeEach(() => {
  box = sandbox()
})
afterEach(() => box.cleanup())

const script = (code: string) => [process.execPath, '-e', code]
const base = () => ({ cwd: box.workspace, env: { ...process.env }, timeoutMs: 30_000 })
const bytes = (text: string) => Buffer.byteLength(text)

const LINE_COUNT = Math.ceil((HOST_OUTPUT_TAIL_BYTES * 1.5) / 100)
const printLines = (write: 'stdout' | 'stderr', last: string) =>
  `for (let i = 0; i < ${LINE_COUNT}; i++) process.${write}.write("line " + String(i).padStart(8, "0") + " " + "x".repeat(84) + "\\n"); process.${write}.write(${JSON.stringify(`${last}\n`)})`

describe('spawnHost output tail', () => {
  test('keeps only the last HOST_OUTPUT_TAIL_BYTES of stdout and output, ending with the last line printed', async () => {
    const logPath = join(box.root, 'logs', 'run.log')
    const last = '{"type":"result","subtype":"success"}'
    const result = await spawnHost(script(printLines('stdout', last)), { ...base(), logPath })

    for (const text of [result.stdout, result.output]) {
      expect(bytes(text)).toBeLessThanOrEqual(HOST_OUTPUT_TAIL_BYTES)
      expect(bytes(text)).toBeGreaterThan(HOST_OUTPUT_TAIL_BYTES - 200)
      expect(text.endsWith(`${last}\n`)).toBe(true)
      expect(text.startsWith('line ')).toBe(true)
    }
    const log = readFileSync(logPath, 'utf8')
    expect(log.startsWith('line 00000000 ')).toBe(true)
    expect(log.endsWith(`${last}\n`)).toBe(true)
    expect(bytes(log)).toBeGreaterThan(HOST_OUTPUT_TAIL_BYTES)
  })

  test('sees every line through onLine even when the kept text is trimmed', async () => {
    let seen = 0
    await spawnHost(script(printLines('stdout', 'done')), { ...base(), onLine: () => { seen++ } })
    expect(seen).toBe(LINE_COUNT + 1)
  })

  test('returns stderr alone, capped the same way', async () => {
    const logPath = join(box.root, 'logs', 'run.log')
    const result = await spawnHost(
      script(`console.log("stdout-only"); ${printLines('stderr', 'Please run /login')}`),
      { ...base(), logPath },
    )

    expect(result.stderr).toBeDefined()
    const stderr = result.stderr ?? ''
    expect(bytes(stderr)).toBeLessThanOrEqual(HOST_OUTPUT_TAIL_BYTES)
    expect(stderr.endsWith('Please run /login\n')).toBe(true)
    expect(stderr).not.toContain('stdout-only')
    expect(result.stdout).toBe('stdout-only\n')
    expect(readFileSync(logPath, 'utf8')).toContain('line 00000000 ')
  })

  test('keeps output under the cap unchanged', async () => {
    const result = await spawnHost(script('console.log("one"); console.error("two"); console.log("three")'), base())
    expect(result.stdout).toBe('one\nthree\n')
    expect(result.stderr).toBe('two\n')
    expect(result.output.split('\n').sort()).toEqual(['', 'one', 'three', 'two'])
  })

  test('keeps a single line longer than the cap as its last bytes', async () => {
    const result = await spawnHost(
      script(`process.stdout.write("é".repeat(${HOST_OUTPUT_TAIL_BYTES}) + "END")`),
      base(),
    )
    expect(bytes(result.stdout)).toBeLessThanOrEqual(HOST_OUTPUT_TAIL_BYTES)
    expect(result.stdout.endsWith('éEND')).toBe(true)
    expect(result.stdout).not.toContain('�')
  })
})
