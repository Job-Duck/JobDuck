import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  AGENT_SESSIONS_PATH as SERVER_AGENT_SESSIONS_PATH, AUGMENT_PATH as SERVER_AUGMENT_PATH, RESUME_COMMAND_PATH as SERVER_RESUME_COMMAND_PATH,
  augmentTools, MAX_MESSAGE_CHARS as SERVER_MAX, parseAugmentBody, SKILLS_MODE,
  BLANK_RUN_HEADER_VALUE as SERVER_BLANK_RUN_HEADER_VALUE, RUN_EFFORT_HEADER as SERVER_RUN_EFFORT_HEADER, RUN_MODEL_HEADER as SERVER_RUN_MODEL_HEADER, runChoiceHeaders,
  type AgentEvent as ServerAgentEvent,
} from '../src/dashboard/agent'
import { ApiError } from '../web/src/lib/api'
import {
  AGENT_SESSIONS_PATH,
  AUGMENT_PATH,
  BUSY_MESSAGE,
  COPY_PROMPT,
  FACTS_CHAT_SCOPE,
  MAX_MESSAGE_CHARS,
  SKILLS_CHAT_SCOPE,
  TOOL_LABELS,
  augmentSkillsBlock,
  chatErrorMessage,
  chatReducer,
  chatStorageKey,
  createSseParser,
  draftsHref,
  entryPointLabel,
  initialChat,
  parseSseFrames,
  RESUME_COMMAND_PATH,
  restoreChat,
  resumeCommandPath,
  roleScope,
  startLabel,
  streamAugment,
  toChatCard,
  toolLabel,
  type AgentEvent,
  type AgentMessage,
  type ChatAction,
  type ChatState,
  type FetchLike,
  type AgentHost,
  BLANK_RUN_HEADER_VALUE,
  RUN_EFFORT_HEADER,
  RUN_MODEL_HEADER,
  runChoiceOf,
} from '../web/src/lib/agent-chat'
import { type ChatStorage, createChatStore } from '../web/src/lib/agent-chat-store'
import { AGENT_SETTINGS_HREF, DEFAULT_EFFORT_LABEL, DEFAULT_MODEL_LABEL, runChoiceText, withAgentChoices } from '../web/src/lib/agent-settings'
import {
  AGENT_GROUP_TITLE, AGENT_HOST_KEY, AUGMENT_EFFORT_KEY, AUGMENT_MODEL_KEY, type SettingsGroup, SETTINGS_GROUPS, visibleFields, withField,
} from '../web/src/lib/forms'
import { routeFromHash } from '../web/src/lib/routing'

type Assert<T extends true> = T
export type ServerEventsFit = Assert<ServerAgentEvent extends AgentEvent ? true : false>
export type WebEventsFit = Assert<AgentEvent extends ServerAgentEvent ? true : false>

const SESSION = '123e4567-e89b-12d3-a456-426614174000'
const PICKED = 'abcdef01-2345-4678-89ab-cdef01234567'
const encoder = new TextEncoder()
const frame = (event: unknown) => `data: ${JSON.stringify(event)}\n\n`

const EVENTS: AgentEvent[] = [
  { type: 'session', sessionId: SESSION },
  { type: 'text', text: 'Proposed 2 facts for Acme — café ✓' },
  { type: 'tool', name: 'save_profile_facts' },
  { type: 'tool_result', name: 'save_fact_drafts', result: { set_id: 3, set: { drafts: [{ id: 1 }] } } },
  { type: 'done', sessionId: SESSION, denials: ['update_profile_fact'], isError: false },
  { type: 'error', message: 'Claude Code exited with code 1 without a result' },
]

describe('SSE parser', () => {
  test('returns complete frames and keeps the tail', () => {
    const text = EVENTS.map(frame).join('')
    const { events, rest } = parseSseFrames(text + 'data: {"type":"te')
    expect(events).toEqual(EVENTS)
    expect(rest).toBe('data: {"type":"te')
  })

  test('every byte split yields the same events, including inside multi-byte characters and mid-JSON', () => {
    const bytes = encoder.encode(EVENTS.map(frame).join(''))
    for (let cut = 1; cut < bytes.length; cut++) {
      const parser = createSseParser()
      const events = [...parser.push(bytes.slice(0, cut)), ...parser.push(bytes.slice(cut)), ...parser.flush()]
      expect(events).toEqual(EVENTS)
    }
  })

  test('one byte at a time', () => {
    const bytes = encoder.encode(EVENTS.map(frame).join(''))
    const parser = createSseParser()
    const events: AgentEvent[] = []
    for (const byte of bytes) events.push(...parser.push(new Uint8Array([byte])))
    expect([...events, ...parser.flush()]).toEqual(EVENTS)
  })

  test('ignores blank lines, comments, unparseable and unknown frames', () => {
    const text = [
      '\n\n',
      ': keep-alive\n\n',
      'data: not json\n\n',
      'data: {"type":"mystery"}\n\n',
      'data: {"type":"text"}\n\n',
      'data: {"type":"tool_result","name":"save_fact_drafts","result":[1]}\n\n',
      'event: ping\n\n',
      frame({ type: 'text', text: 'Hello' }),
      ': comment inside\r\ndata: {"type":"tool","name":"get_profile"}\r\n\r\n',
    ].join('')
    const { events, rest } = parseSseFrames(text)
    expect(events).toEqual([{ type: 'text', text: 'Hello' }, { type: 'tool', name: 'get_profile' }])
    expect(rest).toBe('')
  })

  test('flush parses a final frame without the closing blank line', () => {
    const parser = createSseParser()
    expect(parser.push('data: {"type":"text","text":"Hi"}')).toEqual([])
    expect(parser.flush()).toEqual([{ type: 'text', text: 'Hi' }])
  })
})

const run = (actions: ChatAction[], from: ChatState = initialChat) => actions.reduce(chatReducer, from)
const event = (value: AgentEvent): ChatAction => ({ type: 'event', event: value })
const lastAgent = (state: ChatState) => state.messages.at(-1) as AgentMessage

describe('transcript reducer', () => {
  test('consecutive text deltas build one agent message and the session is stored', () => {
    const state = run([
      { type: 'send', message: 'Augment my profile' },
      event({ type: 'session', sessionId: SESSION }),
      event({ type: 'text', text: 'Reading ' }),
      event({ type: 'text', text: 'your profile.' }),
    ])
    expect(state.running).toBe(true)
    expect(state.sessionId).toBe(SESSION)
    expect(state.messages).toHaveLength(2)
    expect(state.messages[0]).toEqual({ role: 'user', text: 'Augment my profile' })
    expect(lastAgent(state).text).toBe('Reading your profile.')
    expect(lastAgent(state).pending).toBe(true)
  })

  test('tool labels are recorded in order without duplicates, and text after a tool starts a new paragraph', () => {
    const state = run([
      { type: 'send', message: 'Go' },
      event({ type: 'tool', name: 'get_profile' }),
      event({ type: 'text', text: 'Found Acme.' }),
      event({ type: 'tool', name: 'save_profile_facts' }),
      event({ type: 'tool', name: 'get_profile' }),
      event({ type: 'tool', name: 'save_profile_facts' }),
      event({ type: 'text', text: 'Saved.' }),
    ])
    expect(lastAgent(state).tools).toEqual(['Read Profile', 'Saved Proposed Facts'])
    expect(lastAgent(state).text).toBe('Found Acme.\n\nSaved.')
  })

  test('done stores session, denials and isError and ends the turn', () => {
    const state = run([
      { type: 'send', message: 'Go' },
      event({ type: 'done', sessionId: SESSION, denials: ['update_profile_fact', 'Bash', 'Bash'], isError: true }),
    ])
    expect(state.running).toBe(false)
    expect(state.sessionId).toBe(SESSION)
    expect(lastAgent(state)).toMatchObject({ denials: ['Updated Profile Fact', 'Bash'], isError: true, pending: false })
  })

  test('done with a null session keeps the earlier one', () => {
    const state = run([{ type: 'send', message: 'Go' }, event({ type: 'done', sessionId: null, denials: [], isError: false })],
      { ...initialChat, sessionId: SESSION })
    expect(state.sessionId).toBe(SESSION)
  })

  test('error events and thrown errors are recorded', () => {
    const fromEvent = run([{ type: 'send', message: 'Go' }, event({ type: 'error', message: 'boom' })])
    expect(fromEvent.running).toBe(false)
    expect(lastAgent(fromEvent).error).toBe('boom')
    const fromThrow = run([{ type: 'send', message: 'Go' }, { type: 'fail', message: BUSY_MESSAGE }])
    expect(lastAgent(fromThrow).error).toBe(BUSY_MESSAGE)
  })

  test('stop marks a pending turn stopped, end after done changes nothing, reset clears all', () => {
    const stopped = run([{ type: 'send', message: 'Go' }, event({ type: 'text', text: 'Hal' }), { type: 'stopped' }])
    expect(stopped.running).toBe(false)
    expect(lastAgent(stopped)).toMatchObject({ stopped: true, pending: false, text: 'Hal' })
    const done = run([{ type: 'send', message: 'Go' }, event({ type: 'done', sessionId: SESSION, denials: [], isError: false })])
    expect(chatReducer(done, { type: 'end' })).toBe(done)
    expect(chatReducer(done, { type: 'reset' })).toEqual(initialChat)
  })

  test('every augment tool gets a label, from the map or in Title Case', () => {
    for (const tool of augmentTools()) expect(toolLabel(tool)).toBe(TOOL_LABELS[tool] ?? toolLabel(tool.replaceAll('_', ' ')))
    for (const tool of augmentTools()) expect(toolLabel(tool)).not.toBe('Unknown Tool')
    expect(toolLabel('save_profile_facts')).toBe('Saved Proposed Facts')
    expect(toolLabel('save_fact_drafts')).toBe('Saved Fact Drafts')
    expect(toolLabel('list_fact_drafts')).toBe('Listed Fact Drafts')
    expect(toolLabel('request_profile_field')).toBe('Asked For A Profile Field')
    expect(toolLabel('mcp__jobduck__get_profile')).toBe('Read Profile')
    expect(toolLabel('web_fetch')).toBe('Web Fetch')
    expect(toolLabel('Bash')).toBe('Bash')
    expect(toolLabel('')).toBe('Unknown Tool')
  })
})

interface Call {
  input: string
  init: RequestInit
}

function fakeFetch(response: () => Response): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    fetch: async (input, init) => {
      calls.push({ input, init })
      return response()
    },
  }
}

const sseResponse = (chunks: string[]) => new Response(new ReadableStream<Uint8Array>({
  start(controller) {
    for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
    controller.close()
  },
}), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })

describe('streamAugment', () => {
  test('matches the server contract constants', () => {
    expect(AUGMENT_PATH).toBe(SERVER_AUGMENT_PATH)
    expect(MAX_MESSAGE_CHARS).toBe(SERVER_MAX)
    expect(COPY_PROMPT).toStartWith('Augment my profile')
  })

  test('posts only the message on the first turn and streams events', async () => {
    const text = EVENTS.map(frame).join('')
    const { fetch, calls } = fakeFetch(() => sseResponse([text.slice(0, 17), text.slice(17, 90), text.slice(90)]))
    const seen: AgentEvent[] = []
    await streamAugment({ message: 'Augment my profile' }, (value) => seen.push(value), undefined, fetch)
    expect(seen).toEqual(EVENTS)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.input).toBe('/api/agent/augment')
    expect(calls[0]!.init.method).toBe('POST')
    expect(calls[0]!.init.headers).toEqual({ 'X-JobDuck-Dashboard': '1', 'Content-Type': 'application/json' })
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ message: 'Augment my profile' })
  })

  test('posts message and sessionId on a follow-up turn and passes the signal', async () => {
    const { fetch, calls } = fakeFetch(() => sseResponse([]))
    const controller = new AbortController()
    await streamAugment({ message: 'More', sessionId: SESSION }, () => undefined, controller.signal, fetch)
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ message: 'More', sessionId: SESSION })
    expect(calls[0]!.init.signal).toBe(controller.signal)
  })

  test('a null sessionId is not sent', async () => {
    const { fetch, calls } = fakeFetch(() => sseResponse([]))
    await streamAugment({ message: 'Hi', sessionId: null }, () => undefined, undefined, fetch)
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ message: 'Hi' })
  })

  test('a 409 throws ApiError with the server message', async () => {
    const { fetch } = fakeFetch(() => Response.json({ error: 'agent is busy' }, { status: 409 }))
    const error = await streamAugment({ message: 'Hi' }, () => undefined, undefined, fetch).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(409)
    expect((error as ApiError).message).toBe('agent is busy')
    expect(chatErrorMessage(error)).toBe(BUSY_MESSAGE)
  })

  test('other errors keep their message', async () => {
    const { fetch } = fakeFetch(() => new Response('nope', { status: 403, statusText: 'Forbidden' }))
    const error = await streamAugment({ message: 'Hi' }, () => undefined, undefined, fetch).catch((caught: unknown) => caught)
    expect((error as ApiError).status).toBe(403)
    expect(chatErrorMessage(error)).toBe('403 Forbidden')
  })
})

const FIELD_RESULT = { key: 'work_authorization', label: 'Work Authorization', reason: 'Forms ask for it.' }
const DRAFTS_RESULT = { set_id: 7, set: { id: 7, drafts: [{ id: 1 }, { id: 2 }, { id: 3 }] } }

describe('chat cards', () => {
  test('a request_profile_field result becomes a field card and a save_fact_drafts result a drafts card', () => {
    expect(toChatCard('request_profile_field', FIELD_RESULT)).toEqual({ kind: 'field', ...FIELD_RESULT, saved: false })
    expect(toChatCard('save_fact_drafts', DRAFTS_RESULT)).toEqual({ kind: 'drafts', setId: 7, count: 3 })
    expect(toChatCard('request_profile_field', { key: 'x' })).toBeNull()
    expect(toChatCard('save_fact_drafts', { set_id: 'x', set: { drafts: [] } })).toBeNull()
    expect(toChatCard('get_profile', FIELD_RESULT)).toBeNull()
  })

  test('the drafts card links to the set on the Experience Facts tab of the CVs page', () => {
    expect(draftsHref(7)).toBe('#cvs/facts?drafts=7')
    expect(routeFromHash(draftsHref(7))).toEqual({ view: 'cvs', section: 'facts', query: 'drafts=7' })
  })

  test('tool results add cards to the agent message, and field-saved marks only that field of that message', () => {
    const state = run([
      { type: 'send', message: 'Go' },
      event({ type: 'tool', name: 'request_profile_field' }),
      event({ type: 'tool_result', name: 'request_profile_field', result: FIELD_RESULT }),
      event({ type: 'tool_result', name: 'save_fact_drafts', result: DRAFTS_RESULT }),
      event({ type: 'tool_result', name: 'save_fact_drafts', result: { broken: true } }),
      event({ type: 'done', sessionId: SESSION, denials: [], isError: false }),
    ])
    expect(lastAgent(state).cards).toEqual([{ kind: 'field', ...FIELD_RESULT, saved: false }, { kind: 'drafts', setId: 7, count: 3 }])
    const saved = chatReducer(state, { type: 'field-saved', message: 1, key: 'work_authorization' })
    expect(lastAgent(saved).cards[0]).toEqual({ kind: 'field', ...FIELD_RESULT, saved: true })
    expect(chatReducer(state, { type: 'field-saved', message: 0, key: 'work_authorization' }).messages).toEqual(state.messages)
  })
})

function memoryStorage(): ChatStorage & { items: Map<string, string> } {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  }
}

const LONG_ANSWER = Array.from({ length: 40 }, (_, index) => `- **Project ${index + 1}**: cut build time by ${index + 10}%.\n`).join('')

function scriptedFetch(events: AgentEvent[], gate?: Promise<void>): FetchLike {
  return async () => new Response(new ReadableStream<Uint8Array>({
    async start(controller) {
      const [first, ...rest] = events
      if (first) controller.enqueue(encoder.encode(frame(first)))
      await gate
      for (const value of rest) controller.enqueue(encoder.encode(frame(value)))
      controller.close()
    },
  }), { status: 200 })
}

const ANSWER: AgentEvent[] = [
  { type: 'session', sessionId: SESSION },
  { type: 'text', text: LONG_ANSWER },
  { type: 'tool', name: 'save_fact_drafts' },
  { type: 'tool_result', name: 'save_fact_drafts', result: DRAFTS_RESULT },
  { type: 'done', sessionId: SESSION, denials: [], isError: false },
]

describe('chat store', () => {
  test('the answer outlives the chat view: a remount mid-stream neither stops the turn nor loses the transcript', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const store = createChatStore(FACTS_CHAT_SCOPE, { storage: memoryStorage(), fetchImpl: scriptedFetch(ANSWER, gate) })
    const unsubscribe = store.subscribe(() => undefined)
    const turn = store.send('Augment my Acme role')
    await Bun.sleep(0)
    unsubscribe()
    let seen = 0
    store.subscribe(() => {
      seen += 1
    })
    release()
    await turn
    expect(seen).toBeGreaterThan(0)
    const state = store.getState()
    expect(state.running).toBe(false)
    expect(state.sessionId).toBe(SESSION)
    expect(state.messages[0]).toEqual({ role: 'user', text: 'Augment my Acme role' })
    expect(lastAgent(state)).toMatchObject({ text: LONG_ANSWER, pending: false, stopped: false, cards: [{ kind: 'drafts', setId: 7, count: 3 }] })
  })

  test('a refresh after done restores the transcript and session of that scope from storage', async () => {
    const storage = memoryStorage()
    const store = createChatStore(FACTS_CHAT_SCOPE, { storage, fetchImpl: scriptedFetch(ANSWER) })
    let done = 0
    store.onDone(() => {
      done += 1
    })
    await store.send('Augment my Acme role')
    expect(done).toBe(1)
    expect(storage.items.has(chatStorageKey(FACTS_CHAT_SCOPE))).toBe(true)
    const restored = createChatStore(FACTS_CHAT_SCOPE, { storage }).getState()
    expect(restored.sessionId).toBe(SESSION)
    expect(restored.messages[0]).toEqual({ role: 'user', text: 'Augment my Acme role' })
    expect(lastAgent(restored)).toMatchObject({ text: LONG_ANSWER, tools: ['Saved Fact Drafts'], cards: [{ kind: 'drafts', setId: 7, count: 3 }], pending: false })
    expect(createChatStore('role:Acme|Engineer', { storage }).getState()).toEqual(initialChat)
  })

  test('the next turn after a refresh resumes the stored session', async () => {
    const storage = memoryStorage()
    await createChatStore(FACTS_CHAT_SCOPE, { storage, fetchImpl: scriptedFetch(ANSWER) }).send('First')
    const { fetch, calls } = fakeFetch(() => sseResponse([]))
    await createChatStore(FACTS_CHAT_SCOPE, { storage, fetchImpl: fetch }).send('Second')
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ message: 'Second', sessionId: SESSION })
  })

  test('New Chat clears only its own scope', async () => {
    const storage = memoryStorage()
    const facts = createChatStore(FACTS_CHAT_SCOPE, { storage, fetchImpl: scriptedFetch(ANSWER) })
    const role = createChatStore('role:Acme|Engineer', { storage, fetchImpl: scriptedFetch(ANSWER) })
    await facts.send('Facts')
    await role.send('Role')
    facts.reset()
    expect(facts.getState()).toEqual(initialChat)
    expect(storage.items.has(chatStorageKey(FACTS_CHAT_SCOPE))).toBe(false)
    expect(createChatStore(FACTS_CHAT_SCOPE, { storage }).getState()).toEqual(initialChat)
    expect(createChatStore('role:Acme|Engineer', { storage }).getState().messages[0]).toEqual({ role: 'user', text: 'Role' })
  })

  test('a saved field card stays saved after a refresh', async () => {
    const storage = memoryStorage()
    const store = createChatStore(FACTS_CHAT_SCOPE, {
      storage,
      fetchImpl: scriptedFetch([
        { type: 'tool_result', name: 'request_profile_field', result: FIELD_RESULT },
        { type: 'done', sessionId: SESSION, denials: [], isError: false },
      ]),
    })
    await store.send('Go')
    store.fieldSaved(1, 'work_authorization')
    expect(lastAgent(createChatStore(FACTS_CHAT_SCOPE, { storage }).getState()).cards).toEqual([{ kind: 'field', ...FIELD_RESULT, saved: true }])
  })

  test('opening a host session binds it to this scope only, survives a refresh, and the next message resumes it', async () => {
    const storage = memoryStorage()
    const picked = { id: PICKED, title: 'Augment my Acme role' }
    const facts = createChatStore(FACTS_CHAT_SCOPE, { storage, fetchImpl: scriptedFetch(ANSWER) })
    await facts.send('Earlier turn')
    facts.openSession(picked)
    expect(facts.getState()).toEqual({ messages: [], sessionId: PICKED, running: false, opened: picked, run: null })
    expect(createChatStore('role:Acme|Engineer', { storage }).getState()).toEqual(initialChat)

    const { fetch, calls } = fakeFetch(() => sseResponse([]))
    const restored = createChatStore(FACTS_CHAT_SCOPE, { storage, fetchImpl: fetch })
    expect(restored.getState().opened).toEqual(picked)
    await restored.send('Carry on')
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ message: 'Carry on', sessionId: PICKED })

    restored.reset()
    expect(restored.getState()).toEqual(initialChat)
    expect(storage.items.has(chatStorageKey(FACTS_CHAT_SCOPE))).toBe(false)
  })

  test('a session cannot be opened while a turn runs', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const store = createChatStore(FACTS_CHAT_SCOPE, { storage: memoryStorage(), fetchImpl: scriptedFetch(ANSWER, gate) })
    const turn = store.send('Augment my Acme role')
    store.openSession({ id: PICKED, title: 'Other' })
    expect(store.getState().opened).toBeNull()
    release()
    await turn
    expect(store.getState().sessionId).toBe(SESSION)
  })

  test('entry points read as Title Case badges and the resume command comes from a server path', () => {
    expect(['terminal', 'desktop', 'dashboard', 'other', 'vscode'].map(entryPointLabel)).toEqual(['Terminal', 'Desktop', 'Dashboard', 'Other', 'Other'])
    expect(resumeCommandPath(PICKED)).toBe(`/api/agent/resume-command?sessionId=${PICKED}`)
    expect(RESUME_COMMAND_PATH).toBe(SERVER_RESUME_COMMAND_PATH)
    expect(AGENT_SESSIONS_PATH).toBe(SERVER_AGENT_SESSIONS_PATH)
  })

  test('stop aborts the turn and keeps what streamed', async () => {
    const store = createChatStore(FACTS_CHAT_SCOPE, {
      fetchImpl: async (_input, init) => new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(frame({ type: 'text', text: 'Half' })))
          init.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError')))
        },
      }), { status: 200 }),
    })
    const turn = store.send('Go')
    await Bun.sleep(5)
    store.stop()
    await turn
    expect(store.getState().running).toBe(false)
    expect(lastAgent(store.getState())).toMatchObject({ text: 'Half', stopped: true, pending: false })
  })

  test('a reload mid-turn restores the pending answer as stopped, and bad storage restores nothing', () => {
    const pending = {
      messages: [{ role: 'user', text: 'Go' }, { role: 'agent', text: 'Half', tools: [], cards: [], denials: [], pending: true }],
      sessionId: SESSION,
      running: true,
    }
    const state = restoreChat(JSON.stringify(pending))
    expect(state.running).toBe(false)
    expect(state.sessionId).toBe(SESSION)
    expect(lastAgent(state)).toMatchObject({ text: 'Half', pending: false, stopped: true })
    for (const bad of [null, '', 'not json', '[]', '{"messages":[{"role":"system","text":"x"}]}', '{"messages":"x"}']) {
      expect(restoreChat(bad)).toEqual(initialChat)
    }
  })

  test('a storage that throws never breaks the chat', async () => {
    const fail = () => {
      throw new Error('storage unavailable')
    }
    const broken: ChatStorage = { getItem: fail, setItem: fail, removeItem: fail }
    const store = createChatStore(FACTS_CHAT_SCOPE, { storage: broken, fetchImpl: scriptedFetch(ANSWER) })
    await store.send('Go')
    expect(lastAgent(store.getState()).text).toBe(LONG_ANSWER)
    store.reset()
    expect(store.getState()).toEqual(initialChat)
  })
})

describe('augment starts', () => {
  const ROLE_START = {
    role: { company: 'Acme', title: 'Data Engineer', experience_index: 1 },
    target: 'expand:6',
    note: 'focus on the pipeline',
  }

  test('a role scope names the company and title, and skills has its own scope', () => {
    expect(roleScope({ company: 'Acme', title: 'Data Engineer' })).toBe('role:Acme|Data Engineer')
    expect(SKILLS_CHAT_SCOPE).toBe(SKILLS_MODE)
    expect(chatStorageKey(roleScope({ company: 'Acme', title: 'Analyst' }))).not.toBe(chatStorageKey(FACTS_CHAT_SCOPE))
  })

  test('the start label shows what the user asked for, never the server prompt', () => {
    expect(startLabel(ROLE_START)).toBe('Augment my Data Engineer role at Acme: expand to 6 bullets.\nNote: focus on the pipeline')
    expect(startLabel({ role: ROLE_START.role, target: 'fill_gaps' })).toBe('Augment my Data Engineer role at Acme: fill gaps.')
    expect(startLabel({ mode: 'skills' })).toStartWith('Augment my skills')
  })

  test('a role start posts the role, target and note with no message, and the server parses it', async () => {
    const { fetch, calls } = fakeFetch(() => sseResponse([]))
    await streamAugment({ message: '', start: ROLE_START }, () => undefined, undefined, fetch)
    const body: unknown = JSON.parse(calls[0]!.init.body as string)
    expect(body).toEqual(ROLE_START)
    expect(parseAugmentBody(body)).toEqual({ start: { kind: 'role', ...ROLE_START } })
  })

  test('a skills start posts the mode, and a follow-up keeps the message and session', async () => {
    const { fetch, calls } = fakeFetch(() => sseResponse([]))
    await streamAugment({ message: 'also cloud', sessionId: SESSION, start: { mode: 'skills' } }, () => undefined, undefined, fetch)
    const body: unknown = JSON.parse(calls[0]!.init.body as string)
    expect(body).toEqual({ message: 'also cloud', sessionId: SESSION, mode: 'skills' })
    expect(parseAugmentBody(body)).toEqual({ message: 'also cloud', sessionId: SESSION, start: { kind: 'skills' } })
  })

  test('the store sends a start with an empty message and shows its label as the user turn', async () => {
    const bodies: string[] = []
    const answer = scriptedFetch(ANSWER)
    const fetchImpl: FetchLike = async (input, init) => {
      bodies.push(init.body as string)
      return answer(input, init)
    }
    const store = createChatStore(roleScope(ROLE_START.role), { storage: memoryStorage(), fetchImpl })
    await store.send('', ROLE_START)
    expect(JSON.parse(bodies[0]!)).toEqual(ROLE_START)
    expect(store.getState().messages[0]).toEqual({ role: 'user', text: startLabel(ROLE_START) })
    expect(lastAgent(store.getState()).cards).toEqual([{ kind: 'drafts', setId: 7, count: 3 }])
  })

  test('an empty message without a start sends nothing', async () => {
    const { fetch, calls } = fakeFetch(() => sseResponse([]))
    const store = createChatStore(FACTS_CHAT_SCOPE, { storage: memoryStorage(), fetchImpl: fetch })
    await store.send('   ')
    expect(calls).toHaveLength(0)
  })

  test('Augment Skills is blocked with a reason when the cv module or augment_skills is off', () => {
    expect(augmentSkillsBlock({ modules: { cv: true }, cv: { augment_skills: true } })).toBeNull()
    expect(augmentSkillsBlock({ modules: { cv: true }, cv: {} })).toBeNull()
    expect(augmentSkillsBlock({ modules: { cv: false }, cv: { augment_skills: true } })).toContain('CV module')
    expect(augmentSkillsBlock({ modules: { cv: true }, cv: { augment_skills: false } })).toContain('Augment Skills')
    expect(augmentSkillsBlock({ modules: { cv: true }, cv: { augment_skills: false } })).toContain('Settings, CVs')
  })
})

describe('the run choice a chat starts with', () => {
  const doneFrame = frame({ type: 'session', sessionId: PICKED }) + frame({ type: 'done', result: '' })
  const withRun = (model: string, effort: string) => () => new Response(sseResponse([doneFrame]).body, {
    status: 200, headers: { 'Content-Type': 'text/event-stream', [RUN_MODEL_HEADER]: model, [RUN_EFFORT_HEADER]: effort },
  })

  test('the server headers name the run; follow-ups send it back and a refresh keeps it', async () => {
    const storage = memoryStorage()
    const first = fakeFetch(withRun('fable', 'high'))
    const store = createChatStore(SKILLS_CHAT_SCOPE, { storage, fetchImpl: first.fetch })
    await store.send('', { mode: 'skills' })
    expect(store.getState().run).toEqual({ model: 'fable', effort: 'high' })
    expect(JSON.parse(first.calls[0]!.init.body as string)).not.toHaveProperty('model')

    const later = fakeFetch(withRun('fable', 'high'))
    const restored = createChatStore(SKILLS_CHAT_SCOPE, { storage, fetchImpl: later.fetch })
    expect(restored.getState().run).toEqual({ model: 'fable', effort: 'high' })
    await restored.send('More, please.')
    expect(JSON.parse(later.calls[0]!.init.body as string)).toMatchObject({ sessionId: PICKED, model: 'fable', effort: 'high' })
    restored.reset()
    expect(restored.getState().run).toBeNull()
  })

  test('runChoiceOf needs both headers, named as the server names them', () => {
    expect(runChoiceOf(new Headers({ [RUN_MODEL_HEADER]: 'm-big', [RUN_EFFORT_HEADER]: 'high' }))).toEqual({ model: 'm-big', effort: 'high' })
    expect(runChoiceOf(new Headers({ [RUN_MODEL_HEADER]: 'm-big' }))).toBeNull()
    expect(runChoiceOf(new Headers())).toBeNull()
    expect([SERVER_RUN_MODEL_HEADER, SERVER_RUN_EFFORT_HEADER]).toEqual([RUN_MODEL_HEADER, RUN_EFFORT_HEADER])
  })

  test('a blank model or effort travels as the shared non-empty token and reads back blank', () => {
    expect(BLANK_RUN_HEADER_VALUE).toBe(SERVER_BLANK_RUN_HEADER_VALUE)
    expect(BLANK_RUN_HEADER_VALUE).not.toBe('')
    const blank = runChoiceHeaders({ model: '', effort: '' })
    expect(Object.values(blank)).toEqual([BLANK_RUN_HEADER_VALUE, BLANK_RUN_HEADER_VALUE])
    expect(runChoiceOf(new Headers(blank))).toEqual({ model: '', effort: '' })
    expect(runChoiceOf(new Headers(runChoiceHeaders({ model: 'fable', effort: '' })))).toEqual({ model: 'fable', effort: '' })
  })
})

describe('the Agent settings group', () => {
  const hosts: AgentHost[] = [
    { id: 'alpha', label: 'Alpha CLI', canChat: true, models: [{ value: 'm-big', label: 'Big' }, { value: 'm-small', label: 'Small' }], efforts: ['low', 'high'] },
    { id: 'beta', label: 'Beta CLI', canChat: false, models: [], efforts: [] },
  ]
  const group = SETTINGS_GROUPS.find((candidate) => candidate.title === AGENT_GROUP_TITLE)!
  const draftFor = (host: string, model = '', effort = '') => ({ modules: { find: false }, schedule: { host }, agent: { augment: { model, effort } } })
  const optionsOf = (filled: SettingsGroup, key: string) => filled.fields.find((field) => field.key === key)!.options

  test('the Agent options are the registered agents, with Model and Effort right under it from the picked agent', () => {
    const filled = withAgentChoices(group, hosts, draftFor('alpha'))
    expect(visibleFields(filled, draftFor('alpha')).map((field) => field.key)).toEqual([AGENT_HOST_KEY, AUGMENT_MODEL_KEY, AUGMENT_EFFORT_KEY])
    expect(optionsOf(filled, AGENT_HOST_KEY)).toEqual([['alpha', 'Alpha CLI'], ['beta', 'Beta CLI']])
    expect(optionsOf(filled, AUGMENT_MODEL_KEY)).toEqual([['', DEFAULT_MODEL_LABEL], ['m-big', 'Big'], ['m-small', 'Small']])
    expect(optionsOf(filled, AUGMENT_EFFORT_KEY)).toEqual([['', DEFAULT_EFFORT_LABEL], ['low', 'Low'], ['high', 'High']])
    const blank = withAgentChoices(group, hosts, draftFor(''))
    expect(visibleFields(blank, draftFor('')).map((field) => field.key)).toContain(AUGMENT_MODEL_KEY)
  })

  test('an agent with no choices hides Model and Effort, and picking it clears a saved model and effort', () => {
    const draft = draftFor('beta', 'm-big', 'high')
    const filled = withAgentChoices(group, hosts, draft)
    expect(visibleFields(filled, draft).map((field) => field.key)).toEqual([AGENT_HOST_KEY])
    const agentField = filled.fields.find((field) => field.key === AGENT_HOST_KEY)!
    expect(withField(draftFor('alpha', 'm-big', 'high'), agentField, 'beta').agent).toEqual({ augment: { model: '', effort: '' } })
    expect(withField(draftFor('beta', 'm-big', 'low'), agentField, 'alpha').agent).toEqual({ augment: { model: 'm-big', effort: 'low' } })
  })

  test('the Agent help names scheduled runs and dashboard chats, and the web source names no model', () => {
    expect(group.fields.find((field) => field.key === AGENT_HOST_KEY)!.help).toContain('scheduled runs and dashboard chats')
    const web = join(import.meta.dir, '..', 'web')
    for (const file of new Bun.Glob('src/**/*.{ts,tsx}').scanSync({ cwd: web })) {
      expect(readFileSync(join(web, file), 'utf8')).not.toMatch(/['"](fable|opus|sonnet|haiku)['"]/i)
    }
  })

  test('the run note names the model by its adapter label, a blank as the default, and links to Settings', () => {
    const status = { models: hosts[0]!.models }
    expect(runChoiceText(status, { model: 'm-big', effort: 'high' })).toBe('Big · High')
    expect(runChoiceText(status, { model: '', effort: '' })).toBe(`${DEFAULT_MODEL_LABEL} · ${DEFAULT_EFFORT_LABEL}`)
    expect(routeFromHash(AGENT_SETTINGS_HREF)).toMatchObject({ view: 'settings', section: 'general' })
  })
})
