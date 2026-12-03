import { parseArgs } from 'node:util'
import { type SecretStore, osSecretStore } from './credentials'
import { EVAL_API_KEY_SECRET } from './settings'

export const KEY_PROMPT = 'Anthropic API key for skill evals (input hidden): '
export const KEY_SAVED_MESSAGE = 'Eval API key saved to the OS credential store.'
export const KEY_DELETED_MESSAGE = 'Eval API key deleted from the OS credential store.'
export const KEY_ABSENT_MESSAGE = 'No eval API key was in the OS credential store; nothing deleted.'
export const KEY_EMPTY_MESSAGE = 'test-sites eval:key: the key is empty; nothing was saved.'
export const KEY_ABORTED_MESSAGE = 'test-sites eval:key: aborted; nothing was saved.'
export const KEY_NO_TTY_MESSAGE = 'needs an interactive terminal to read the key without echo.'

export const EXIT_ABORTED = 130

const CTRL_C = '\u0003'
const CTRL_D = '\u0004'
const BACKSPACE = '\b'
const DELETE = '\u007f'
const LINE_ENDS = new Set(['\r', '\n', CTRL_D])

export class PromptAbortedError extends Error {
  constructor() {
    super(KEY_ABORTED_MESSAGE)
    this.name = 'PromptAbortedError'
  }
}

export type HiddenReader = (prompt: string) => Promise<string>

export const readHiddenLine: HiddenReader = (prompt) => new Promise((resolve, reject) => {
  const { stdin, stderr } = process
  if (!stdin.isTTY) {
    reject(new Error(KEY_NO_TTY_MESSAGE))
    return
  }
  let value = ''
  const finish = (settle: () => void) => {
    stdin.off('data', onData)
    stdin.setRawMode(false)
    stdin.pause()
    stderr.write('\n')
    settle()
  }
  const onData = (chunk: string) => {
    for (const char of chunk) {
      if (char === CTRL_C) return finish(() => reject(new PromptAbortedError()))
      if (LINE_ENDS.has(char)) return finish(() => resolve(value))
      value = char === BACKSPACE || char === DELETE ? value.slice(0, -1) : value + char
    }
  }
  stderr.write(prompt)
  stdin.setEncoding('utf8')
  stdin.setRawMode(true)
  stdin.resume()
  stdin.on('data', onData)
})

export interface KeyCommandDeps {
  store: SecretStore
  readSecret: HiddenReader
  log: (line: string) => void
  error: (line: string) => void
}

const defaultDeps = (): KeyCommandDeps => ({
  store: osSecretStore,
  readSecret: readHiddenLine,
  log: (line) => console.log(line),
  error: (line) => console.error(line),
})

export async function runKeyCommand(argv: string[], deps: KeyCommandDeps = defaultDeps()): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { delete: { type: 'boolean', default: false } }, strict: true })
  if (values.delete) {
    const deleted = await deps.store.delete(EVAL_API_KEY_SECRET)
    deps.log(deleted ? KEY_DELETED_MESSAGE : KEY_ABSENT_MESSAGE)
    return 0
  }
  let key: string
  try {
    key = (await deps.readSecret(KEY_PROMPT)).trim()
  } catch (caught) {
    if (caught instanceof PromptAbortedError) {
      deps.error(caught.message)
      return EXIT_ABORTED
    }
    throw caught
  }
  if (key === '') {
    deps.error(KEY_EMPTY_MESSAGE)
    return 1
  }
  await deps.store.set({ ...EVAL_API_KEY_SECRET, value: key })
  deps.log(KEY_SAVED_MESSAGE)
  return 0
}

if (import.meta.main) {
  runKeyCommand(process.argv.slice(2)).then((code) => process.exit(code), (error: unknown) => {
    console.error(`test-sites eval:key: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
