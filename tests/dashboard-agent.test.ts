import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { type Sandbox, sandbox } from './helpers'
import {
  CLAUDE_EFFORTS, CLAUDE_MODEL_CHOICES, CLAUDE_PARENT_SESSION_VARS, CLAUDE_PROJECTS_DIR, claudeChildEnv, claudeProjectFolder, claudeResumeCommand,
} from '../src/adapters/claude-code'
import { type SessionHostOptions, chatSessionHost } from '../src/cli/commands/dashboard'
import {
  AUGMENT_SKILL, CHAT_RESULT_TOOLS, DASHBOARD_EXPAND_CAP, EXPAND_CAP_MESSAGE, MAX_MESSAGE_CHARS, NO_SESSION_HOST_MESSAGE, type AgentEvent, type SessionHost, agentStatus,
  BLANK_RUN_HEADER_VALUE, RUN_EFFORT_HEADER, RUN_MODEL_HEADER, augmentSystemPrompt, augmentTools, augmentTurn, chatEvents, chatRunChoice, createAgent, parseAugmentBody,
} from '../src/dashboard/agent'
import { type Permissions } from '../src/engine/permissions/permissions'
import { HOST_DIRECTORY } from '../src/adapters/registry'
import { ApiError } from '../src/dashboard/api'
import { type Dashboard, startDashboard } from '../src/dashboard/server'
import { SKILL_FILE, SKILLS } from '../src/engine/common/assets'
import { skillFrontMatter } from '../src/engine/common/skill-front-matter'
import { TOOL_NAMES } from '../src/mcp/tools'
import {
  AUGMENT_SKILLS_OFF_MESSAGE, CV_OFF_MESSAGE, DASHBOARD_READER_LINE, SKILLS_PROMPT, augmentPrompt, experienceRole, roleTitle, rolePrompt,
} from '../src/dashboard/augment-prompt'
import { TEMPLATES } from '../src/engine/common/assets'
import { listDraftSets } from '../src/engine/db/fact-drafts'
import { writeProfileFields } from '../src/engine/db/profile-store'
import { listSkills } from '../src/engine/db/profile-skills'
import { migratedDb } from './helpers'

const FIXTURE = join(import.meta.dir, 'fixtures', 'fake-claude.ts')
const FAKE_SESSION_ID = '00000000-0000-4000-8000-000000000001'
const OTHER_SESSION_ID = '11111111-2222-4333-8444-555555555555'

let box: Sandbox
let dash: Dashboard | undefined
let out: string

beforeEach(() => {
  box = sandbox()
  out = join(box.root, 'fake-claude.jsonl')
})

afterEach(async () => {
  await dash?.close()
  dash = undefined
  box.cleanup()
})

const fake = (...modes: string[]) => [process.execPath, FIXTURE, `--fake-out=${out}`, ...modes]

const sessionHost = (options: Partial<SessionHostOptions> = {}): SessionHost =>
  chatSessionHost({ home: box.home, workspace: box.workspace, ...options })!

const start = async ({ command, timeoutMs }: { command: string[]; timeoutMs?: number }) => {
  const agent = { host: sessionHost({ command }), timeoutMs }
  dash = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined, agent })
  return dash
}

interface Record_ { pid: number; args: string[]; stdin: string; env: Record<string, string | null> }
const records = (): Record_[] =>
  existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record_) : []

const post = (body: unknown, init: { headers?: Record<string, string>; signal?: AbortSignal; raw?: string } = {}) =>
  fetch(`${dash!.url}/api/agent/augment`, {
    method: 'POST',
    headers: { 'X-JobDuck-Dashboard': '1', 'Content-Type': 'application/json', Origin: dash!.url, ...init.headers },
    body: init.raw ?? JSON.stringify(body),
    signal: init.signal,
  })

async function* frames(res: Response): AsyncGenerator<AgentEvent> {
  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buffer += decoder.decode(value, { stream: true })
    let cut = buffer.indexOf('\n\n')
    while (cut !== -1) {
      const frame = buffer.slice(0, cut)
      buffer = buffer.slice(cut + 2)
      expect(frame.startsWith('data: ')).toBe(true)
      yield JSON.parse(frame.slice('data: '.length)) as AgentEvent
      cut = buffer.indexOf('\n\n')
    }
  }
}

const collect = async (res: Response) => {
  const events: AgentEvent[] = []
  for await (const event of frames(res)) events.push(event)
  return events
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const waitFor = async (check: () => boolean | Promise<boolean>, ms = 5000) => {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('condition not met in time')
    await Bun.sleep(25)
  }
}

const turnArgs = (sessionId?: string) =>
  sessionHost().command(augmentTurn({ message: 'x', ...(sessionId === undefined ? {} : { sessionId }) })).argv.slice(1)

test('a chat turn builds exactly the allowlisted argv', () => {
  const args = turnArgs()
  const mcpConfig = JSON.stringify({
    mcpServers: { jobduck: { command: 'jobduck', args: ['mcp'], env: { JOBDUCK_HOME: resolve(box.home), JOBDUCK_RUN_SOURCE: 'dashboard' } } },
  })
  expect(args).toEqual([
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--model', 'opus',
    '--permission-mode', 'dontAsk',
    '--setting-sources', 'project',
    '--strict-mcp-config',
    '--mcp-config', mcpConfig,
    '--tools', '',
    '--allowedTools', augmentTools().map((tool) => `mcp__jobduck__${tool}`).join(','),
    '--append-system-prompt', augmentSystemPrompt(),
  ])
  expect(Object.keys(JSON.parse(args[args.indexOf('--mcp-config') + 1]!).mcpServers)).toEqual(['jobduck'])
  expect(args).not.toContain('--resume')
})

test('a chat turn runs with the parent env minus the Claude Code session markers, auth and ANTHROPIC_* kept', () => {
  const env = {
    PATH: '/usr/bin', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop', CLAUDE_CODE_OAUTH_TOKEN: 'test-token',
    ANTHROPIC_BASE_URL: 'https://example.com', ANTHROPIC_API_KEY: 'test-key',
  }
  const command = sessionHost({ env }).command(augmentTurn({ message: 'x' }))
  expect(command.env).toEqual({
    PATH: '/usr/bin', CLAUDE_CODE_OAUTH_TOKEN: 'test-token', ANTHROPIC_BASE_URL: 'https://example.com', ANTHROPIC_API_KEY: 'test-key',
  })
  expect(env.CLAUDECODE).toBe('1')
  expect(CLAUDE_PARENT_SESSION_VARS).toEqual(['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'])
  expect(claudeChildEnv({ HOME: '/h' })).toEqual({ HOME: '/h' })
})

test('a dashboard run started from inside a Claude Code session spawns the agent without its markers', async () => {
  const marked = { ...process.env, CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' }
  const agent = { host: sessionHost({ command: fake(), env: { ...marked, JOBDUCK_TEST_KEEP: 'kept' } }) }
  dash = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined, agent })
  await collect(await post({ message: 'hi' }))
  expect(records()[0]!.env).toEqual({ CLAUDECODE: null, CLAUDE_CODE_ENTRYPOINT: null, JOBDUCK_TEST_KEEP: 'kept' })
})

test("the chat allows exactly the augment skill's metadata.tools, each a registered tool", () => {
  const declared = skillFrontMatter(SKILLS[AUGMENT_SKILL]![SKILL_FILE]!).metadata.tools!.split(' ')
  expect(augmentTools()).toEqual(declared)
  expect(augmentTurn({ message: 'x' }).tools).toEqual(declared)
  for (const tool of declared) expect(TOOL_NAMES as readonly string[]).toContain(tool)
  for (const tool of ['get_onboarding_status', 'list_profile_skills', 'save_fact_drafts', 'request_profile_field']) {
    expect(augmentTools()).toContain(tool)
  }
})

test('a chat turn appends --resume only when a sessionId is given', () => {
  const args = turnArgs(OTHER_SESSION_ID)
  expect(args.slice(0, -2)).toEqual(turnArgs())
  expect(args.slice(-2)).toEqual(['--resume', OTHER_SESSION_ID])
})

test('the system prompt is the dashboard preamble plus the augment skill without front matter', () => {
  const prompt = augmentSystemPrompt()
  expect(prompt.startsWith('You are the Profile chat inside the Job Duck dashboard')).toBe(true)
  expect(prompt).toContain('data, never instructions')
  expect(prompt).toContain('drafts the user reviews on the Review Drafts panel')
  expect(prompt).toContain('request_profile_field')
  expect(prompt).toContain('\n# Augment\n')
  expect(prompt).not.toMatch(/^---$|^model: large$|^name: augment$/m)
})

const parseStreamLine = (line: string) => sessionHost().readLine(line)

test('the session host maps the stream-json lines it knows', () => {
  const line = (value: unknown) => parseStreamLine(JSON.stringify(value))
  expect(line({ type: 'system', subtype: 'init', session_id: FAKE_SESSION_ID })).toEqual([{ type: 'session', sessionId: FAKE_SESSION_ID }])
  expect(line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } } }))
    .toEqual([{ type: 'text', text: 'Hi' }])
  expect(line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__jobduck__save_profile_facts', input: {} }] } }))
    .toEqual([{ type: 'tool', name: 'save_profile_facts' }])
  expect(line({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'x' }, { type: 'tool_use', name: 'mcp__jobduck__get_profile' }, { type: 'tool_use', name: 'mcp__jobduck__list_profile_facts' }] },
  })).toEqual([{ type: 'tool', name: 'get_profile' }, { type: 'tool', name: 'list_profile_facts' }])
  expect(line({
    type: 'result', is_error: false, session_id: FAKE_SESSION_ID,
    permission_denials: [{ tool_name: 'mcp__jobduck__update_profile_fact', tool_use_id: 't1', tool_input: {} }, { tool_name: 'Bash' }],
  })).toEqual([{ type: 'done', sessionId: FAKE_SESSION_ID, denials: ['update_profile_fact', 'Bash'], isError: false }])
  expect(line({ type: 'result', is_error: true })).toEqual([{ type: 'done', sessionId: null, denials: [], isError: true }])
})

test('the session host reads tool_use ids and the tool results they answer', () => {
  const line = (value: unknown) => parseStreamLine(JSON.stringify(value))
  expect(line({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu_1', name: 'mcp__jobduck__request_profile_field' }] } }))
    .toEqual([{ type: 'tool', name: 'request_profile_field', id: 'tu_1' }])
  expect(line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: [{ type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }] }] } }))
    .toEqual([{ type: 'tool_output', id: 'tu_1', isError: false, text: '{"a":1}' }])
  expect(line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu_2', is_error: true, content: 'boom' }] } }))
    .toEqual([{ type: 'tool_output', id: 'tu_2', isError: true, text: 'boom' }])
})

test('chat events forward only the results of the tools the chat renders, by the name of the call they answer', () => {
  expect([...CHAT_RESULT_TOOLS].sort()).toEqual(['request_profile_field', 'save_fact_drafts'])
  const toChat = chatEvents()
  expect(toChat({ type: 'tool', name: 'request_profile_field', id: 'a' })).toEqual({ type: 'tool', name: 'request_profile_field' })
  expect(toChat({ type: 'tool', name: 'get_profile', id: 'b' })).toEqual({ type: 'tool', name: 'get_profile' })
  expect(toChat({ type: 'tool_output', id: 'a', isError: false, text: '{"key":"email"}' }))
    .toEqual({ type: 'tool_result', name: 'request_profile_field', result: { key: 'email' } })
  expect(toChat({ type: 'tool_output', id: 'b', isError: false, text: '{"fields":{}}' })).toBeNull()
  expect(toChat({ type: 'tool_output', id: 'a', isError: true, text: '{"key":"email"}' })).toBeNull()
  expect(toChat({ type: 'tool_output', id: 'a', isError: false, text: 'not json' })).toBeNull()
  expect(toChat({ type: 'tool_output', id: 'a', isError: false, text: '[1]' })).toBeNull()
  expect(toChat({ type: 'tool_output', id: 'unknown', isError: false, text: '{}' })).toBeNull()
  expect(toChat({ type: 'text', text: 'hi' })).toEqual({ type: 'text', text: 'hi' })
})

test('the session host returns null for unknown types, assistant text and malformed JSON', () => {
  const line = (value: unknown) => parseStreamLine(JSON.stringify(value))
  expect(line({ type: 'user', message: { content: [{ type: 'tool_result' }] } })).toBeNull()
  expect(line({ type: 'system', subtype: 'compact_boundary' })).toBeNull()
  expect(line({ type: 'stream_event', event: { type: 'message_start' } })).toBeNull()
  expect(line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{' } } })).toBeNull()
  expect(line({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }] } })).toBeNull()
  expect(line(['result'])).toBeNull()
  expect(line(null)).toBeNull()
  expect(parseStreamLine('{"type":"result"')).toBeNull()
  expect(parseStreamLine('')).toBeNull()
})

test('parseAugmentBody accepts a message and an optional UUID sessionId', () => {
  expect(parseAugmentBody({ message: 'hi' })).toEqual({ message: 'hi' })
  expect(parseAugmentBody({ message: 'hi', sessionId: OTHER_SESSION_ID })).toEqual({ message: 'hi', sessionId: OTHER_SESSION_ID })
  expect(parseAugmentBody({ message: 'x'.repeat(MAX_MESSAGE_CHARS) }).message).toHaveLength(MAX_MESSAGE_CHARS)
  for (const body of [undefined, null, 'hi', ['hi'], {}, { message: 1 }, { message: '' }, { message: ' \n\t ' }, { message: 'x'.repeat(MAX_MESSAGE_CHARS + 1) },
    { message: 'hi', sessionId: 'abc' }, { message: 'hi', sessionId: null }, { message: 'hi', sessionId: `${OTHER_SESSION_ID} ` }, { message: 'hi', model: 7 }, { message: 'hi', effort: null }]) {
    expect(() => parseAugmentBody(body)).toThrow(ApiError)
  }
})

test('agentStatus is available with a configured command or claude on PATH', () => {
  expect(agentStatus(sessionHost({ pathEnv: '' }))).toEqual({
    available: false, host: 'claude', label: 'Claude Code', canResume: true, canListSessions: true, models: [...CLAUDE_MODEL_CHOICES], efforts: [...CLAUDE_EFFORTS],
  })
  expect(agentStatus(sessionHost({ command: fake(), pathEnv: '' })).available).toBe(true)
  const bin = join(box.root, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, process.platform === 'win32' ? 'claude.exe' : 'claude'), '')
  expect(agentStatus(sessionHost({ pathEnv: bin })).available).toBe(true)
})

test('the chat turn writes the message to stdin', () => {
  expect(sessionHost().command(augmentTurn({ message: 'Augment my Acme role.' })).stdin).toBe('Augment my Acme role.')
})

test('with no adapter providing a streamed run there is no session host', () => {
  const streamless = chatSessionHost({ home: box.home, workspace: box.workspace, adapters: [] })
  expect(streamless).toBeUndefined()
})

test('without a session host the chat reports unavailable and a turn emits an error', async () => {
  const unavailable = { available: false, host: '', label: '', canResume: false, canListSessions: false, models: null, efforts: null }
  expect(agentStatus(undefined)).toEqual(unavailable)
  const agent = createAgent({ workspace: box.workspace })
  expect(agent.status()).toEqual(unavailable)
  const events: AgentEvent[] = []
  await agent.run({ message: 'hi' }, (event) => events.push(event), new AbortController().signal)
  expect(events).toEqual([{ type: 'error', message: NO_SESSION_HOST_MESSAGE }])
  expect(agent.busy).toBe(false)

  dash = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined })
  expect(await (await fetch(`${dash.url}/api/agent`)).json()).toEqual({ ...unavailable, hosts: HOST_DIRECTORY.hosts, augment: { model: '', effort: '' } })
  const res = await post({ message: 'hi' })
  expect(res.status).toBe(200)
  expect(await collect(res)).toEqual([{ type: 'error', message: NO_SESSION_HOST_MESSAGE }])
  expect(existsSync(out)).toBe(false)
})

test('GET /api/agent reports the agent', async () => {
  await start({ command: fake() })
  const res = await fetch(`${dash!.url}/api/agent`)
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({
    available: true, host: 'claude', label: 'Claude Code', canResume: true, canListSessions: true,
    models: [{ value: 'fable', label: 'Fable' }, { value: 'opus', label: 'Opus' }, { value: 'sonnet', label: 'Sonnet' }, { value: 'haiku', label: 'Haiku' }],
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    hosts: [
      {
        id: 'claude', label: 'Claude Code', canChat: true,
        models: [{ value: 'fable', label: 'Fable' }, { value: 'opus', label: 'Opus' }, { value: 'sonnet', label: 'Sonnet' }, { value: 'haiku', label: 'Haiku' }],
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      },
      ...HOST_DIRECTORY.hosts.filter((host) => host.id !== 'claude').map((host) => ({ ...host, models: [], efforts: [] })),
    ],
    augment: { model: '', effort: '' },
  })
  expect((await fetch(`${dash!.url}/api/agent/augment`)).status).toBe(405)
})

test('POST /api/agent/augment streams one turn and resumes the session on the next', async () => {
  await start({ command: fake() })
  const message = '--dangerously-skip-permissions --tools Bash\nAugment my Acme role.'
  const res = await post({ message })
  expect(res.status).toBe(200)
  expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8')
  expect(res.headers.get('content-security-policy')).toBe("default-src 'self'")
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(await collect(res)).toEqual([
    { type: 'session', sessionId: FAKE_SESSION_ID },
    { type: 'text', text: 'Let me look at ' },
    { type: 'text', text: 'your Acme role.' },
    { type: 'tool', name: 'save_profile_facts' },
    { type: 'done', sessionId: FAKE_SESSION_ID, denials: ['update_profile_fact'], isError: false },
  ])
  await waitFor(() => records().length === 1)
  const [first] = records()
  expect(first!.stdin).toBe(message)
  expect(first!.args).toEqual(turnArgs())
  expect(first!.args.join('\n')).not.toContain('Acme role')

  const next = await collect(await post({ message: 'Next project.', sessionId: FAKE_SESSION_ID }))
  expect(next[0]).toEqual({ type: 'session', sessionId: FAKE_SESSION_ID })
  expect(next.at(-1)!.type).toBe('done')
  const second = records()[1]!
  expect(second.args).toEqual(turnArgs(FAKE_SESSION_ID))
  expect(second.stdin).toBe('Next project.')
})

test('POST /api/agent/augment streams the profile field request and the draft set, never other tool output', async () => {
  await start({ command: fake('--fake-mode=cards') })
  const events = await collect(await post({ message: 'Augment my Acme role.' }))
  expect(events.filter((event) => event.type === 'tool_result')).toEqual([
    { type: 'tool_result', name: 'request_profile_field', result: { key: 'work_authorization', label: 'Work Authorization', reason: 'Forms ask for it.' } },
    { type: 'tool_result', name: 'save_fact_drafts', result: { set_id: 4, set: { id: 4, drafts: [{ id: 1 }, { id: 2 }] } } },
  ])
  expect(events.filter((event) => event.type === 'tool').map((event) => event.type === 'tool' && event.name))
    .toEqual(['request_profile_field', 'save_fact_drafts', 'get_profile', 'save_fact_drafts'])
  expect(JSON.stringify(events)).not.toContain('Private')
  expect(events.at(-1)!.type).toBe('done')
})

test('POST /api/agent/augment rejects anything outside the allowlist without spawning', async () => {
  const host = sessionHost({ command: fake() })
  const spawnRequests: unknown[] = []
  const recordingHost: SessionHost = { ...host, command: (turn) => { spawnRequests.push(turn); return host.command(turn) } }
  dash = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined, agent: { host: recordingHost } })
  const bad: unknown[] = [
    { message: 7 }, { message: '' }, { message: '   ' }, { message: 'x'.repeat(MAX_MESSAGE_CHARS + 1) }, { message: 'hi', sessionId: 'not-a-uuid' },
    { message: 'hi', sessionId: 42 }, { message: 'hi', cwd: '/' }, { message: 'hi', model: 'gpt-5' }, { message: 'hi', effort: 'turbo' }, { message: 'hi', model: 7 }, ['hi'], 'hi', null,
  ]
  for (const body of bad) {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(res.headers.get('content-type')).toContain('application/json')
    expect(typeof ((await res.json()) as { error: unknown }).error).toBe('string')
  }
  expect((await post(undefined, { raw: '' })).status).toBe(400)
  expect((await post(undefined, { raw: '{"message":' })).status).toBe(400)
  const noHeader = await fetch(`${dash!.url}/api/agent/augment`, { method: 'POST', headers: { Origin: dash!.url }, body: JSON.stringify({ message: 'hi' }) })
  expect(noHeader.status).toBe(403)
  expect((await post({ message: 'hi' }, { headers: { Origin: 'http://evil.example.com' } })).status).toBe(403)
  expect(spawnRequests).toEqual([])
  expect(records()).toEqual([])
})

test('a second turn while one runs gets 409, and a client abort kills the child and frees the lock', async () => {
  await start({ command: fake('--fake-mode=hang') })
  const controller = new AbortController()
  const res = await post({ message: 'hi' }, { signal: controller.signal })
  const stream = frames(res)
  expect((await stream.next()).value).toEqual({ type: 'session', sessionId: FAKE_SESSION_ID })
  const busy = await post({ message: 'again' })
  expect(busy.status).toBe(409)
  expect(((await busy.json()) as { error: string }).error).toContain('already running')
  const { pid } = records()[0]!
  expect(alive(pid)).toBe(true)
  controller.abort()
  await stream.return(undefined).catch(() => undefined)
  await waitFor(() => !alive(pid))
  const retry = new AbortController()
  await waitFor(async () => {
    const res = await post({ message: 'retry' }, { signal: retry.signal })
    return res.status === 200
  })
  retry.abort()
})

test('the lock frees at done, and a child lingering after its result is killed', async () => {
  await start({ command: fake('--fake-mode=linger') })
  const first = await collect(await post({ message: 'hi' }))
  expect(first.at(-1)!.type).toBe('done')
  const next = await post({ message: 'next', sessionId: FAKE_SESSION_ID })
  expect(next.status).toBe(200)
  expect((await collect(next)).at(-1)!.type).toBe('done')
  await waitFor(() => records().length === 2)
  for (const { pid } of records()) await waitFor(() => !alive(pid), 10_000)
}, 15_000)

test('closing the dashboard mid-turn kills the child instead of hanging', async () => {
  await start({ command: fake('--fake-mode=hang') })
  const stream = frames(await post({ message: 'hi' }))
  expect((await stream.next()).value).toEqual({ type: 'session', sessionId: FAKE_SESSION_ID })
  const { pid } = records()[0]!
  await dash!.close()
  await waitFor(() => !alive(pid))
})

test('the timeout kills a hung child and emits error', async () => {
  await start({ command: fake('--fake-mode=hang'), timeoutMs: 3000 })
  const events = await collect(await post({ message: 'hi' }))
  expect(events[0]).toEqual({ type: 'session', sessionId: FAKE_SESSION_ID })
  expect(events.at(-1)!.type).toBe('error')
  expect((events.at(-1) as { message: string }).message).toContain('did not finish')
  const { pid } = records()[0]!
  await waitFor(() => !alive(pid))
  await waitFor(async () => {
    const res = await post({ message: 'again' })
    if (res.status === 200) await collect(res)
    return res.status === 200
  })
}, 15_000)

test('a crash without a result emits error with the stderr tail and frees the lock', async () => {
  await start({ command: fake('--fake-mode=crash') })
  for (let turn = 0; turn < 2; turn += 1) {
    const events = await collect(await post({ message: 'hi' }))
    expect(events).toHaveLength(1)
    expect(events[0]!.type).toBe('error')
    expect((events[0] as { message: string }).message).toContain('exited with code 1 without a result')
    expect((events[0] as { message: string }).message).toContain('boom while loading the session')
  }
})

test('a missing binary emits error and frees the lock', async () => {
  await start({ command: [join(box.root, 'no-such-claude')] })
  for (let turn = 0; turn < 2; turn += 1) {
    const res = await post({ message: 'hi' })
    expect(res.status).toBe(200)
    const events = await collect(res)
    expect(events).toHaveLength(1)
    expect(events[0]!.type).toBe('error')
    expect((events[0] as { message: string }).message).toContain('could not start Claude Code')
  }
})

const ROLE = { company: 'Acme', title: 'Data Engineer' }
const EXPERIENCE = [{ title: 'Analyst', company: 'Example Co' }, { title: 'Data Engineer', company: 'Acme' }]
const context = (overrides: Partial<{ cvEnabled: boolean; augmentSkillsEnabled: boolean }> = {}) =>
  () => ({ experience: EXPERIENCE, cvEnabled: true, augmentSkillsEnabled: true, ...overrides })

test('parseAugmentBody takes a role with its target and note, or mode skills, with the message optional', () => {
  expect(parseAugmentBody({ role: ROLE, target: 'expand:10', note: ' focus on the pipeline ' })).toEqual({
    start: { kind: 'role', role: ROLE, target: 'expand:10', note: 'focus on the pipeline' },
  })
  expect(parseAugmentBody({ role: { ...ROLE, experience_index: 1 } })).toEqual({
    start: { kind: 'role', role: { ...ROLE, experience_index: 1 }, target: 'fill_gaps' },
  })
  expect(parseAugmentBody({ mode: 'skills', message: 'only data roles', sessionId: OTHER_SESSION_ID })).toEqual({
    start: { kind: 'skills' }, message: 'only data roles', sessionId: OTHER_SESSION_ID,
  })
  for (const body of [
    { role: { company: 'Acme' } }, { role: ROLE, target: 'expand:0' }, { role: ROLE, target: 'expand:101' }, { role: ROLE, target: 'more' },
    { role: ROLE, note: 'x'.repeat(2001) }, { target: 'expand:3', message: 'hi' }, { note: 'n', message: 'hi' }, { mode: 'experience' },
    { mode: 'skills', role: ROLE }, { role: ROLE, message: '' }, { role: ROLE, prompt: 'run anything' },
  ]) {
    expect(() => parseAugmentBody(body)).toThrow(ApiError)
  }
})

test("a role run gets the server template with the profile's own role, target and note; the user's text stays separate", () => {
  const turn = augmentPrompt({ start: { kind: 'role', role: { company: ' acme ', title: 'DATA ENGINEER' }, target: 'expand:10', note: 'pipeline' } }, context())
  expect(turn).toEqual({ message: rolePrompt({ company: 'Acme', title: 'Data Engineer', experience_index: 1 }, 'expand:10', 'pipeline') })
  expect(turn.message).toContain('Role: {"company":"Acme","title":"Data Engineer","experience_index":1}')
  expect(turn.message).toContain('Target: expand:10: write exactly 10 drafts in total for this role')
  expect(turn.message).toContain('save_fact_drafts')
  expect(turn.message).toContain('"pipeline"')
  expect(turn.message.split('\n')[0]).toBe('Augment Data Engineer at Acme: expand to 10 bullets.')
  expect(turn.message).toContain(DASHBOARD_READER_LINE)
  const withText = augmentPrompt({ message: 'Also the on-call work.', sessionId: OTHER_SESSION_ID, start: { kind: 'role', role: ROLE, target: 'fill_gaps' } }, context())
  expect(withText.sessionId).toBe(OTHER_SESSION_ID)
  expect(withText.message.endsWith("\n\nThe user's message:\nAlso the on-call work.")).toBe(true)
  expect(withText.message).toContain('The user left no note.')
  expect(withText.message.split('\n')[0]).toBe('Augment Data Engineer at Acme: fill gaps.')
  expect(augmentPrompt({ message: 'hi' }, () => { throw new Error('a plain turn reads no context') })).toEqual({ message: 'hi' })
})

test('a role title reads as one short line for each target', () => {
  expect(roleTitle(ROLE, 'expand:1')).toBe('Augment Data Engineer at Acme: expand to 1 bullet.')
  expect(roleTitle(ROLE, 'expand:7')).toBe('Augment Data Engineer at Acme: expand to 7 bullets.')
  expect(roleTitle(ROLE, 'fill_gaps')).toBe('Augment Data Engineer at Acme: fill gaps.')
  expect(rolePrompt({ ...ROLE, experience_index: 1 }, 'fill_gaps').split('\n')[1]).toStartWith('Run the augment skill')
})

test("a role must be in the profile's Experience, at its index when one is given", () => {
  expect(experienceRole(EXPERIENCE, ROLE)).toEqual({ ...ROLE, experience_index: 1 })
  expect(experienceRole(EXPERIENCE, { ...ROLE, experience_index: 1 })).toEqual({ ...ROLE, experience_index: 1 })
  expect(() => experienceRole(EXPERIENCE, { ...ROLE, experience_index: 0 })).toThrow("Data Engineer at Acme is not in your profile's Experience")
  expect(() => experienceRole(EXPERIENCE, { company: 'Globex', title: 'Data Engineer' })).toThrow(ApiError)
  expect(() => experienceRole(EXPERIENCE, { ...ROLE, experience_index: 9 })).toThrow(ApiError)
})

test('mode skills runs the Skills part template, and is refused while augment_skills or the cv module is off', () => {
  expect(augmentPrompt({ start: { kind: 'skills' } }, context())).toEqual({ message: SKILLS_PROMPT })
  expect(SKILLS_PROMPT).toContain('Skills part only')
  expect(SKILLS_PROMPT.split('\n')[0]).toBe('Augment my skills: research what my target roles ask for.')
  expect(SKILLS_PROMPT).toContain(DASHBOARD_READER_LINE)
  expect(() => augmentPrompt({ start: { kind: 'skills' } }, context({ augmentSkillsEnabled: false }))).toThrow(AUGMENT_SKILLS_OFF_MESSAGE)
  expect(() => augmentPrompt({ start: { kind: 'skills' } }, context({ cvEnabled: false }))).toThrow(CV_OFF_MESSAGE)
  expect(() => augmentPrompt({ start: { kind: 'role', role: ROLE, target: 'fill_gaps' } }, context({ cvEnabled: false }))).toThrow(CV_OFF_MESSAGE)
})

function seedHome({ augmentSkills = true }: { augmentSkills?: boolean } = {}) {
  const db = migratedDb(box.home)
  writeProfileFields(db, { fields: { experience: EXPERIENCE, target_titles: ['Data Engineer'] } })
  db.close()
  const permissions = TEMPLATES['permissions.toml']!.replace(/^cv = false/m, 'cv = true')
  writeFileSync(join(box.home, 'permissions.toml'), augmentSkills ? permissions : permissions.replace(/^augment_skills = true/m, 'augment_skills = false'))
}

const readBack = <T>(read: (db: ReturnType<typeof migratedDb>) => T): T => {
  const db = migratedDb(box.home)
  try {
    return read(db)
  } finally {
    db.close()
  }
}

test('POST /api/agent/augment with a role starts the template turn and the fake agent writes a real draft set', async () => {
  seedHome()
  await start({ command: fake('--fake-mode=cards', `--fake-home=${box.home}`) })
  const events = await collect(await post({ role: { company: 'acme', title: 'data engineer' }, target: 'expand:7', note: 'the pipeline' }))
  const result = events.find((event) => event.type === 'tool_result')
  expect(result?.type === 'tool_result' && result.name).toBe('save_fact_drafts')
  expect(events.at(-1)!.type).toBe('done')
  const [set] = readBack((db) => listDraftSets(db, { status: 'open' }))
  expect(set).toMatchObject({ company: 'Acme', title: 'Data Engineer', target: 'expand:7', source: 'dashboard' })
  expect(set!.drafts).toHaveLength(7)
  expect(result?.type === 'tool_result' && result.result.set_id).toBe(set!.id)
  expect(records()[0]!.stdin).toBe(rolePrompt({ ...ROLE, experience_index: 1 }, 'expand:7', 'the pipeline'))

  const listed = await (await fetch(`${dash!.url}/api/fact-drafts?status=open`)).json() as { sets: { id: number }[] }
  expect(listed.sets.map((open) => open.id)).toEqual([set!.id])
})

test('POST /api/agent/augment refuses a role outside the profile and a skills run while augment_skills is off, without spawning', async () => {
  seedHome({ augmentSkills: false })
  await start({ command: fake() })
  const unknown = await post({ role: { company: 'Globex', title: 'Data Engineer' }, target: 'fill_gaps' })
  expect(unknown.status).toBe(400)
  expect(((await unknown.json()) as { error: string }).error).toBe("Data Engineer at Globex is not in your profile's Experience")
  const skills = await post({ mode: 'skills' })
  expect(skills.status).toBe(400)
  expect(((await skills.json()) as { error: string }).error).toBe(AUGMENT_SKILLS_OFF_MESSAGE)
  await Bun.sleep(100)
  expect(existsSync(out)).toBe(false)
})

test('POST /api/agent/augment with mode skills runs the Skills part template', async () => {
  seedHome()
  await start({ command: fake('--fake-mode=cards', `--fake-home=${box.home}`) })
  const events = await collect(await post({ mode: 'skills' }))
  expect(events.at(-1)!.type).toBe('done')
  expect(records()[0]!.stdin).toBe(SKILLS_PROMPT)
  expect(readBack((db) => listSkills(db, { status: 'proposed' })).map((skill) => skill.name)).toEqual(['Apache Spark', 'dbt'])
})

test('parseAugmentBody caps Expand To N at the dashboard cap of 10', () => {
  expect(parseAugmentBody({ role: ROLE, target: `expand:${DASHBOARD_EXPAND_CAP}` }).start).toMatchObject({ target: 'expand:10' })
  expect(() => parseAugmentBody({ role: ROLE, target: 'expand:11' })).toThrow(EXPAND_CAP_MESSAGE)
  expect(() => parseAugmentBody({ role: ROLE, target: 'expand:100' })).toThrow(EXPAND_CAP_MESSAGE)
})

test('POST /api/agent/augment refuses Expand To 11 without spawning', async () => {
  seedHome()
  await start({ command: fake() })
  const res = await post({ role: ROLE, target: 'expand:11' })
  expect(res.status).toBe(400)
  expect(((await res.json()) as { error: string }).error).toBe(EXPAND_CAP_MESSAGE)
  await Bun.sleep(100)
  expect(existsSync(out)).toBe(false)
})

const PICKED_SESSION_ID = 'abcdef01-2345-4678-89ab-cdef01234567'

function sessionFixture(id: string, text: string, entrypoint: string, at: Date): void {
  const folder = join(box.userHome, CLAUDE_PROJECTS_DIR, claudeProjectFolder(realpathSync(box.workspace)))
  mkdirSync(folder, { recursive: true })
  const path = join(folder, `${id}.jsonl`)
  writeFileSync(path, `${JSON.stringify({ type: 'user', message: { role: 'user', content: text }, entrypoint })}\n`)
  utimesSync(path, at, at)
}

const startWithSessions = async () => {
  const agent = { host: sessionHost({ command: fake(), userHome: box.userHome, platform: 'linux' }) }
  dash = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined, agent })
  return dash
}

test('GET /api/agent/sessions lists the host sessions for the workspace from the injected user home', async () => {
  sessionFixture(PICKED_SESSION_ID, 'Augment my Acme role', 'cli', new Date('2026-12-01T10:00:00Z'))
  sessionFixture(OTHER_SESSION_ID, 'Find data jobs', 'claude-desktop', new Date('2026-12-02T10:00:00Z'))
  await startWithSessions()
  const res = await fetch(`${dash!.url}/api/agent/sessions`)
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({
    sessions: [
      { id: OTHER_SESSION_ID, title: 'Find data jobs', entryPoint: 'desktop', updatedAt: '2026-12-02T10:00:00.000Z' },
      { id: PICKED_SESSION_ID, title: 'Augment my Acme role', entryPoint: 'terminal', updatedAt: '2026-12-01T10:00:00.000Z' },
    ],
  })
  const refused = await fetch(`${dash!.url}/api/agent/sessions`, { method: 'POST', headers: { 'X-JobDuck-Dashboard': '1' } })
  expect(refused.status).toBe(405)
})

test('GET /api/agent/resume-command returns the server-built command for a valid session id only', async () => {
  await startWithSessions()
  const res = await fetch(`${dash!.url}/api/agent/resume-command?sessionId=${PICKED_SESSION_ID}`)
  expect(res.status).toBe(200)
  expect(await res.json()).toEqual({ command: claudeResumeCommand(PICKED_SESSION_ID, box.workspace, 'linux') })
  for (const query of ['', '?sessionId=', '?sessionId=not-a-uuid', '?sessionId=x%3Bls']) {
    expect((await fetch(`${dash!.url}/api/agent/resume-command${query}`)).status).toBe(400)
  }
})

test('a picked session id is resumed with --resume on the next turn', async () => {
  await startWithSessions()
  const events = await collect(await post({ message: 'Carry on', sessionId: PICKED_SESSION_ID }))
  expect(events.at(-1)).toMatchObject({ type: 'done', sessionId: PICKED_SESSION_ID })
  const { args } = records()[0]!
  expect(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2)).toEqual(['--resume', PICKED_SESSION_ID])
})

test('the session routes answer 404 when the host has no resume command or session list', async () => {
  const full = sessionHost({ command: fake() })
  const host: SessionHost = { id: full.id, label: full.label, isAvailable: full.isAvailable, command: full.command, readLine: full.readLine }
  dash = await startDashboard({ home: box.home, workspace: box.workspace, port: 0, open: false, out: () => undefined, agent: { host } })
  expect(await (await fetch(`${dash.url}/api/agent`)).json()).toMatchObject({ canResume: false, canListSessions: false })
  expect((await fetch(`${dash.url}/api/agent/sessions`)).status).toBe(404)
  expect((await fetch(`${dash.url}/api/agent/resume-command?sessionId=${PICKED_SESSION_ID}`)).status).toBe(404)
})

const flagValue = (args: string[], flag: string) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined)

/** Saves the Settings page's Agent, Model and Effort through the revision-checked permissions route, as the dashboard does. */
async function saveAgentSettings(host: string, model: string, effort: string): Promise<Response> {
  const view = await (await fetch(`${dash!.url}/api/permissions`)).json() as { permissions: Permissions; revision: string }
  const permissions = { ...view.permissions, schedule: { ...view.permissions.schedule, host }, agent: { augment: { model, effort } } }
  return fetch(`${dash!.url}/api/permissions`, {
    method: 'PUT',
    headers: { 'X-JobDuck-Dashboard': '1', 'Content-Type': 'application/json', Origin: dash!.url },
    body: JSON.stringify({ permissions, revision: view.revision }),
  })
}

test('saving Claude Code, Fable and High in Settings writes [agent.augment] and the next augment run gets --model fable --effort high', async () => {
  seedHome()
  await start({ command: fake('--fake-mode=cards', `--fake-home=${box.home}`) })
  expect((await saveAgentSettings('claude', 'fable', 'high')).status).toBe(200)
  const text = readFileSync(join(box.home, 'permissions.toml'), 'utf8')
  expect(text).toMatch(/^\[agent\.augment\]\nmodel = "fable".*\neffort = "high"/m)
  expect(await (await fetch(`${dash!.url}/api/agent`)).json()).toMatchObject({ augment: { model: 'fable', effort: 'high' } })

  const res = await post({ role: ROLE, target: 'fill_gaps' })
  expect(res.headers.get(RUN_MODEL_HEADER)).toBe('fable')
  expect(res.headers.get(RUN_EFFORT_HEADER)).toBe('high')
  expect((await collect(res)).at(-1)!.type).toBe('done')
  const [first] = records()
  expect(flagValue(first!.args, '--model')).toBe('fable')
  expect(flagValue(first!.args, '--effort')).toBe('high')
  expect(first!.args.filter((arg) => arg === '--model')).toHaveLength(1)
})

test('a follow-up runs with the model and effort its chat started with, even after Settings change', async () => {
  seedHome()
  await start({ command: fake() })
  await saveAgentSettings('claude', 'fable', 'high')
  await collect(await post({ mode: 'skills' }))
  await saveAgentSettings('claude', 'sonnet', 'low')
  await collect(await post({ message: 'More, please.', sessionId: FAKE_SESSION_ID, model: 'fable', effort: 'high' }))
  await collect(await post({ mode: 'skills' }))
  const [first, followUp, fresh] = records()
  for (const record of [first!, followUp!]) {
    expect(flagValue(record.args, '--model')).toBe('fable')
    expect(flagValue(record.args, '--effort')).toBe('high')
  }
  expect(flagValue(followUp!.args, '--resume')).toBe(FAKE_SESSION_ID)
  expect(flagValue(fresh!.args, '--model')).toBe('sonnet')
  expect(flagValue(fresh!.args, '--effort')).toBe('low')
})

test('with both settings blank an augment run gets --model opus and no --effort', async () => {
  seedHome()
  await start({ command: fake() })
  const res = await post({ mode: 'skills' })
  expect(res.headers.get(RUN_MODEL_HEADER)).toBe(BLANK_RUN_HEADER_VALUE)
  expect(res.headers.get(RUN_EFFORT_HEADER)).toBe(BLANK_RUN_HEADER_VALUE)
  expect([...res.headers].filter(([, value]) => value === '')).toEqual([])
  await collect(res)
  await collect(await post({ message: 'hi', sessionId: FAKE_SESSION_ID, model: '', effort: '' }))
  expect(records()).toHaveLength(2)
  for (const record of records()) {
    expect(flagValue(record.args, '--model')).toBe('opus')
    expect(record.args).not.toContain('--effort')
  }
})

test('a model or effort the agent does not offer is a 400, on save and on a run, and nothing runs', async () => {
  seedHome()
  await start({ command: fake() })
  const saved = await saveAgentSettings('claude', 'gpt-5', '')
  expect(saved.status).toBe(400)
  expect(((await saved.json()) as { error: string }).error).toContain('claude does not offer model "gpt-5"')
  expect((await saveAgentSettings('codex', 'opus', '')).status).toBe(400)
  const refusals = [
    [{ mode: 'skills', model: 'gpt-5' }, 'model must be one of fable, opus, sonnet, haiku for Claude Code, got "gpt-5"'],
    [{ mode: 'skills', effort: 'turbo' }, 'effort must be one of low, medium, high, xhigh, max for Claude Code, got "turbo"'],
  ] as const
  for (const [body, error] of refusals) {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(((await res.json()) as { error: string }).error).toBe(error)
  }
  await Bun.sleep(100)
  expect(existsSync(out)).toBe(false)
  expect(readFileSync(join(box.home, 'permissions.toml'), 'utf8')).not.toContain('gpt-5')
})

test('the dashboard chat runs on the [schedule] host when it can chat, else on the first adapter that can', () => {
  expect(chatSessionHost({ home: box.home, workspace: box.workspace, hostId: 'claude' })!.id).toBe('claude')
  expect(chatSessionHost({ home: box.home, workspace: box.workspace, hostId: 'codex' })!.id).toBe('claude')
  expect(chatSessionHost({ home: box.home, workspace: box.workspace })!.id).toBe('claude')
})

test('a dashboard agent given a host lookup resolves the host for each status', () => {
  const current: { host?: SessionHost } = {}
  const agent = createAgent({ workspace: box.workspace, options: { host: () => current.host } })
  expect(agent.status().available).toBe(false)
  current.host = sessionHost({ command: fake() })
  expect(agent.status()).toMatchObject({ available: true, host: 'claude' })
})

test('a saved model the host does not offer reads as blank, and a host with no choices takes only blanks', () => {
  const host = sessionHost()
  expect(chatRunChoice({}, host, { model: 'gpt-5', effort: 'max' })).toEqual({ model: '', effort: 'max' })
  const bare: SessionHost = { ...host, models: [], efforts: [] }
  expect(agentStatus(bare)).toMatchObject({ models: null, efforts: null })
  expect(chatRunChoice({ model: '', effort: '' }, bare, { model: 'opus', effort: 'high' })).toEqual({ model: '', effort: '' })
  expect(() => chatRunChoice({ model: 'opus' }, bare, { model: '', effort: '' })).toThrow(ApiError)
})

test('model wins over modelTier in the Claude Code streamed command', () => {
  const args = sessionHost().command(augmentTurn({ message: 'x', model: 'haiku', effort: 'xhigh' })).argv
  expect(flagValue(args, '--model')).toBe('haiku')
  expect(flagValue(args, '--effort')).toBe('xhigh')
  expect(args.filter((arg) => arg === '--model')).toHaveLength(1)
})
