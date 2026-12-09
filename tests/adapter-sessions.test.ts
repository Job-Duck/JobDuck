import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, readFileSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Sandbox, sandbox } from './helpers'
import {
  CLAUDE_PROJECTS_DIR, SESSION_HEAD_BYTES, SESSION_TITLE_CHARS, UNTITLED_SESSION, claudeCode, claudeProjectFolder, claudeResumeCommand,
} from '../src/adapters/claude-code'
import { nodeSessionFiles } from '../src/adapters/common/session-files'
import { codex } from '../src/adapters/codex'
import { gemini } from '../src/adapters/gemini'
import type { SessionFiles } from '../src/adapters/host-adapter'

const ID_A = 'aaaaaaaa-0000-4000-8000-000000000001'
const ID_B = 'bbbbbbbb-0000-4000-8000-000000000002'
const ID_C = 'cccccccc-0000-4000-8000-000000000003'
const ID_D = 'dddddddd-0000-4000-8000-000000000004'
const ID_E = 'eeeeeeee-0000-4000-8000-000000000005'
const BASE_MS = Date.UTC(2026, 11, 1, 12, 0, 0)
const MINUTE_MS = 60_000

let box: Sandbox
let folder: string

beforeEach(() => {
  box = sandbox()
  folder = join(box.userHome, CLAUDE_PROJECTS_DIR, claudeProjectFolder(realpathSync(box.workspace)))
})

afterEach(() => box.cleanup())

const line = (value: unknown) => `${JSON.stringify(value)}\n`
const user = (content: unknown, extra: Record<string, unknown> = {}) =>
  line({ type: 'user', message: { role: 'user', content }, entrypoint: 'cli', ...extra })

function session(id: string, body: string, minutesAgo: number): string {
  mkdirSync(folder, { recursive: true })
  const path = join(folder, `${id}.jsonl`)
  writeFileSync(path, body)
  const at = new Date(BASE_MS - minutesAgo * MINUTE_MS)
  utimesSync(path, at, at)
  return path
}

function spyFiles(): { files: SessionFiles; heads: Array<{ path: string; maxBytes: number }> } {
  const heads: Array<{ path: string; maxBytes: number }> = []
  return {
    heads,
    files: {
      ...nodeSessionFiles,
      readHead: (path, maxBytes) => {
        heads.push({ path, maxBytes })
        return nodeSessionFiles.readHead(path, maxBytes)
      },
    },
  }
}

test('Claude Code folder names replace every character but letters and digits with a dash', () => {
  expect(claudeProjectFolder('/Users/you/Documents/JobDuck.Test')).toBe('-Users-you-Documents-JobDuck-Test')
  expect(claudeProjectFolder('/home/you/.jobs/search_2026')).toBe('-home-you--jobs-search-2026')
  expect(claudeProjectFolder('/home/you/my jobs')).toBe('-home-you-my-jobs')
  expect(claudeProjectFolder('C:\\Users\\you\\jobs')).toBe('C--Users-you-jobs')
})

test('the resume command changes to the workspace and resumes the session, quoted for each shell', () => {
  expect(claudeResumeCommand(ID_A, '/Users/you/jobs', 'darwin')).toBe(`cd /Users/you/jobs && claude --resume ${ID_A}`)
  expect(claudeResumeCommand(ID_A, '/home/you/my jobs', 'linux')).toBe(`cd '/home/you/my jobs' && claude --resume ${ID_A}`)
  expect(claudeResumeCommand(ID_A, "/home/you/Bob's $HOME jobs", 'linux'))
    .toBe(`cd '/home/you/Bob'\\''s $HOME jobs' && claude --resume ${ID_A}`)
  expect(claudeResumeCommand(ID_A, 'C:\\Users\\you\\jobs', 'win32')).toBe(`cd /d C:\\Users\\you\\jobs && claude --resume ${ID_A}`)
  expect(claudeResumeCommand(ID_A, 'C:\\Users\\you\\My Jobs', 'win32')).toBe(`cd /d "C:\\Users\\you\\My Jobs" && claude --resume ${ID_A}`)
  expect(claudeCode.resumeCommand).toBe(claudeResumeCommand)
})

test('only Claude Code declares a resume command and a session list', () => {
  for (const adapter of [codex, gemini]) {
    expect(adapter.resumeCommand).toBeUndefined()
    expect(adapter.listSessions).toBeUndefined()
  }
})

test('listSessions lists the workspace sessions newest first with title, entry point and time', () => {
  session(ID_A, [
    line({ type: 'summary', summary: 'old' }),
    user('<command-name>/clear</command-name>'),
    user('Caveat: local command output', { isMeta: true }),
    user('\n  Augment my   Acme role  \nRun the augment skill on this role.'),
    user('a later message that is never read'),
  ].join(''), 30)
  session(ID_B, user([{ type: 'text', text: 'Find data jobs' }], { entrypoint: 'claude-desktop' }), 5)
  session(ID_C, user('Run the augment skill', { entrypoint: 'sdk-cli' }), 10)
  session(ID_D, user('Something else', { entrypoint: 'vscode' }), 20)
  session(ID_E, user('Augment my skills', { entrypoint: 'sdk-ts' }), 25)
  writeFileSync(join(folder, 'notes.jsonl'), user('not a session'))
  mkdirSync(join(folder, `${ID_A.replace('a', 'e')}.jsonl`))

  expect(claudeCode.listSessions!(box.workspace, { userHome: box.userHome })).toEqual([
    { id: ID_B, title: 'Find data jobs', entryPoint: 'desktop', updatedAt: new Date(BASE_MS - 5 * MINUTE_MS).toISOString() },
    { id: ID_C, title: 'Run the augment skill', entryPoint: 'dashboard', updatedAt: new Date(BASE_MS - 10 * MINUTE_MS).toISOString() },
    { id: ID_D, title: 'Something else', entryPoint: 'other', updatedAt: new Date(BASE_MS - 20 * MINUTE_MS).toISOString() },
    { id: ID_E, title: 'Augment my skills', entryPoint: 'dashboard', updatedAt: new Date(BASE_MS - 25 * MINUTE_MS).toISOString() },
    { id: ID_A, title: 'Augment my Acme role', entryPoint: 'terminal', updatedAt: new Date(BASE_MS - 30 * MINUTE_MS).toISOString() },
  ])
})

test('listSessions reads only the newest files up to the limit, each from its head within the byte cap', () => {
  session(ID_A, user('oldest'), 30)
  session(ID_B, user('newest'), 1)
  session(ID_C, user('middle'), 10)
  const { files, heads } = spyFiles()
  const sessions = claudeCode.listSessions!(box.workspace, { userHome: box.userHome, files, limit: 2 })
  expect(sessions.map((entry) => entry.id)).toEqual([ID_B, ID_C])
  expect(heads.map((head) => head.path)).toEqual([join(folder, `${ID_B}.jsonl`), join(folder, `${ID_C}.jsonl`)])
  expect(heads.every((head) => head.maxBytes === SESSION_HEAD_BYTES)).toBe(true)
})

test('listSessions shortens long titles and leaves a session with no user line in its head untitled', () => {
  session(ID_A, user('word '.repeat(60)), 1)
  session(ID_B, user('x'.repeat(SESSION_HEAD_BYTES * 2)), 2)
  session(ID_C, line({ type: 'summary', summary: 'no user yet', entrypoint: 'cli' }), 3)
  const [long, capped, empty] = claudeCode.listSessions!(box.workspace, { userHome: box.userHome })
  expect(long!.title.length).toBe(SESSION_TITLE_CHARS)
  expect(long!.title.endsWith('…')).toBe(true)
  expect(capped!.title).toBe(UNTITLED_SESSION)
  expect(empty).toMatchObject({ title: UNTITLED_SESSION, entryPoint: 'terminal' })
})

test('listSessions changes nothing on disk and returns nothing without a session folder', () => {
  const path = session(ID_A, user('Augment my profile'), 1)
  const before = { text: readFileSync(path, 'utf8'), mtimeMs: statSync(path).mtimeMs }
  claudeCode.listSessions!(box.workspace, { userHome: box.userHome })
  expect({ text: readFileSync(path, 'utf8'), mtimeMs: statSync(path).mtimeMs }).toEqual(before)
  expect(claudeCode.listSessions!(join(box.root, 'elsewhere'), { userHome: box.userHome })).toEqual([])
  expect(claudeCode.listSessions!(box.workspace, { userHome: join(box.root, 'no-user-home') })).toEqual([])
})
