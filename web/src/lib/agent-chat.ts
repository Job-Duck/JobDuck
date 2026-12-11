import { ApiError, errorMessage, isConflict } from './api'
import { cvsTabHref } from './cvs'
import { targetLabel } from './fact-drafts'

const DATA_FIELD = 'data:'

export const AGENT_STATUS_PATH = '/api/agent'
export const AUGMENT_PATH = '/api/agent/augment'
export const MAX_MESSAGE_CHARS = 8000

export type AgentEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string }
  | { type: 'tool_result'; name: string; result: Record<string, unknown> }
  | { type: 'done'; sessionId: string | null; denials: string[]; isError: boolean }
  | { type: 'error'; message: string }

export interface ModelOption {
  value: string
  label: string
}

/** A registered agent as the server's adapter declares it: the web holds no model names of its own. */
export interface AgentHost {
  id: string
  label: string
  canChat: boolean
  models: readonly ModelOption[]
  efforts: readonly string[]
}

/** The model and effort a chat runs with; blank means the agent's default for each. */
export interface RunChoice {
  model: string
  effort: string
}

export const RUN_MODEL_HEADER = 'X-JobDuck-Model'
export const RUN_EFFORT_HEADER = 'X-JobDuck-Effort'
export const BLANK_RUN_HEADER_VALUE = '-'

export interface AgentStatus {
  available: boolean
  host: string
  label: string
  canResume: boolean
  canListSessions: boolean
  models: readonly ModelOption[] | null
  efforts: readonly string[] | null
  hosts: AgentHost[]
  augment: RunChoice
}

export const AGENT_SESSIONS_PATH = '/api/agent/sessions'
export const RESUME_COMMAND_PATH = '/api/agent/resume-command'
export const resumeCommandPath = (sessionId: string) => `${RESUME_COMMAND_PATH}?sessionId=${encodeURIComponent(sessionId)}`

export type SessionEntryPoint = 'terminal' | 'desktop' | 'dashboard' | 'other'

export interface HostSession {
  id: string
  title: string
  entryPoint: SessionEntryPoint
  updatedAt: string
}

export const ENTRY_POINT_LABELS: Record<SessionEntryPoint, string> = {
  terminal: 'Terminal', desktop: 'Desktop', dashboard: 'Dashboard', other: 'Other',
}

export const entryPointLabel = (entryPoint: string) => ENTRY_POINT_LABELS[entryPoint as SessionEntryPoint] ?? ENTRY_POINT_LABELS.other

/** A host session the user picked for this chat scope; its earlier turns live in the host, not in this transcript. */
export interface OpenedSession {
  id: string
  title: string
}

export interface RoleRef {
  company: string
  title: string
  experience_index?: number
}

/** What a run the dashboard starts runs on; the server turns it into the agent's prompt. */
export type AugmentStart = { role: RoleRef; target: string; note?: string } | { mode: 'skills' }

export interface AugmentBody {
  message?: string
  sessionId?: string | null
  start?: AugmentStart
  run?: RunChoice | null
}

export const SKILLS_CHAT_SCOPE = 'skills'
export const roleScope = (role: Pick<RoleRef, 'company' | 'title'>) => `role:${role.company}|${role.title}`

/** Why the settings block an Augment Skills run, or null when they allow it; mirrors the server's own check. */
export function augmentSkillsBlock(permissions: Record<string, Record<string, unknown> | undefined>): string | null {
  if (permissions.modules?.cv !== true) return 'Turn on the CV module in Settings to augment your skills.'
  if (permissions.cv?.augment_skills === false) return 'Turn on Augment Skills in Settings, CVs, to research skills.'
  return null
}

export function startLabel(start: AugmentStart): string {
  if ('mode' in start) return 'Augment my skills: research what my target roles ask for.'
  const base = `Augment my ${start.role.title} role at ${start.role.company}: ${targetLabel(start.target).toLowerCase()}.`
  return start.note ? `${base}\nNote: ${start.note}` : base
}

export const COPY_PROMPT =
  'Augment my profile: run the Job Duck augment skill. Read the Experience in my profile and propose atomic facts ' +
  '(one action each, with its outcome and metrics), then save them as proposed facts so I can review them in the dashboard.'

export const BUSY_MESSAGE = 'Your agent is still finishing the last message. Try again in a moment.'

export const TOOL_LABELS: Record<string, string> = {
  get_permissions: 'Checked Permissions',
  get_profile: 'Read Profile',
  list_profile_facts: 'Listed Profile Facts',
  save_profile_facts: 'Saved Proposed Facts',
  update_profile_fact: 'Updated Profile Fact',
  save_fact_drafts: 'Saved Fact Drafts',
  list_profile_skills: 'Listed Profile Skills',
  propose_skills: 'Proposed Skills',
  search_jobs: 'Searched Postings',
  list_fact_drafts: 'Listed Fact Drafts',
  request_profile_field: 'Asked For A Profile Field',
  get_cv: 'Read CV',
  edit_cv: 'Saved Edited CV',
}

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)

export function toolLabel(name: string): string {
  const bare = name.replace(/^mcp__.+?__/, '')
  const known = TOOL_LABELS[bare]
  if (known) return known
  const words = bare.split(/[_\s-]+/).filter(Boolean)
  return words.length > 0 ? words.map(capitalize).join(' ') : 'Unknown Tool'
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

export function toAgentEvent(value: unknown): AgentEvent | null {
  if (!isRecord(value)) return null
  switch (value.type) {
    case 'session':
      return typeof value.sessionId === 'string' ? { type: 'session', sessionId: value.sessionId } : null
    case 'text':
      return typeof value.text === 'string' ? { type: 'text', text: value.text } : null
    case 'tool':
      return typeof value.name === 'string' ? { type: 'tool', name: value.name } : null
    case 'tool_result':
      return typeof value.name === 'string' && isRecord(value.result) ? { type: 'tool_result', name: value.name, result: value.result } : null
    case 'done':
      return (typeof value.sessionId === 'string' || value.sessionId === null) && isStringArray(value.denials)
        ? { type: 'done', sessionId: value.sessionId, denials: value.denials, isError: value.isError === true }
        : null
    case 'error':
      return typeof value.message === 'string' ? { type: 'error', message: value.message } : null
    default:
      return null
  }
}

function parseFrame<E>(frame: string, convert: (value: unknown) => E | null): E | null {
  const data = frame
    .split(/\r?\n/)
    .filter((line) => line.startsWith(DATA_FIELD))
    .map((line) => line.slice(DATA_FIELD.length).replace(/^ /, ''))
  if (data.length === 0) return null
  try {
    return convert(JSON.parse(data.join('\n')))
  } catch {
    return null
  }
}

export function parseSseFrames(buffer: string): { events: AgentEvent[]; rest: string }
export function parseSseFrames<E>(buffer: string, convert: (value: unknown) => E | null): { events: E[]; rest: string }
export function parseSseFrames(buffer: string, convert: (value: unknown) => unknown = toAgentEvent): { events: unknown[]; rest: string } {
  const frames = buffer.split(/\r?\n\r?\n/)
  const rest = frames.pop() ?? ''
  const events = frames.flatMap((frame) => {
    const event = parseFrame(frame, convert)
    return event ? [event] : []
  })
  return { events, rest }
}

export interface SseParser<E = AgentEvent> {
  push(chunk: Uint8Array | string): E[]
  flush(): E[]
}

export function createSseParser(): SseParser
export function createSseParser<E>(convert: (value: unknown) => E | null): SseParser<E>
export function createSseParser(convert: (value: unknown) => unknown = toAgentEvent): SseParser<unknown> {
  const decoder = new TextDecoder()
  let buffer = ''
  const take = (text: string) => {
    const { events, rest } = parseSseFrames(buffer + text, convert)
    buffer = rest
    return events
  }
  return {
    push: (chunk) => take(typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })),
    flush: () => {
      const events = take(`${decoder.decode()}\n\n`)
      buffer = ''
      return events
    },
  }
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>

const defaultFetch: FetchLike = (input, init) => fetch(input, init)

/** The model and effort the server says a turn runs with, or null when it named none. */
export function runChoiceOf(headers: Headers): RunChoice | null {
  const model = headers.get(RUN_MODEL_HEADER)
  const effort = headers.get(RUN_EFFORT_HEADER)
  if (model === null || effort === null) return null
  const blankable = (value: string) => value === BLANK_RUN_HEADER_VALUE ? '' : value
  return { model: blankable(model), effort: blankable(effort) }
}

/** POSTs a run to the dashboard and reads its event stream to the end; a refusal before the stream throws its error. */
export async function postEventStream<E>(
  path: string,
  payload: unknown,
  convert: (value: unknown) => E | null,
  onEvent: (event: E) => void,
  { signal, fetchImpl = defaultFetch, onResponse }: { signal?: AbortSignal; fetchImpl?: FetchLike; onResponse?: (res: Response) => void } = {},
): Promise<void> {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'X-JobDuck-Dashboard': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }
  if (signal) init.signal = signal
  const res = await fetchImpl(path, init)
  if (!res.ok) {
    const data: unknown = await res.json().catch(() => ({}))
    const message = isRecord(data) && typeof data.error === 'string' ? data.error : `${res.status} ${res.statusText}`
    throw new ApiError(res.status, message)
  }
  onResponse?.(res)
  if (!res.body) throw new Error('Your agent sent no reply.')
  const parser = createSseParser(convert)
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    for (const event of parser.push(value)) onEvent(event)
  }
  for (const event of parser.flush()) onEvent(event)
}

export async function streamAugment(
  body: AugmentBody,
  onEvent: (event: AgentEvent) => void,
  signal?: AbortSignal,
  fetchImpl: FetchLike = defaultFetch,
  onRun?: (run: RunChoice) => void,
): Promise<void> {
  const payload = {
    ...(body.message ? { message: body.message } : {}),
    ...(body.sessionId ? { sessionId: body.sessionId } : {}),
    ...body.start,
    ...(body.run ? { model: body.run.model, effort: body.run.effort } : {}),
  }
  await postEventStream(AUGMENT_PATH, payload, toAgentEvent, onEvent, {
    ...(signal ? { signal } : {}),
    fetchImpl,
    onResponse: (res) => {
      const run = runChoiceOf(res.headers)
      if (run && onRun) onRun(run)
    },
  })
}

export function chatErrorMessage(error: unknown): string {
  return isConflict(error) ? BUSY_MESSAGE : errorMessage(error)
}

export interface UserMessage {
  role: 'user'
  text: string
}

export interface FieldRequestCard {
  kind: 'field'
  key: string
  label: string
  reason: string
  saved: boolean
}

export interface DraftsCard {
  kind: 'drafts'
  setId: number
  count: number
}

export type ChatCard = FieldRequestCard | DraftsCard

export const draftsHref = (setId: number) => cvsTabHref('facts', `drafts=${setId}`)

export function toChatCard(name: string, result: Record<string, unknown>): ChatCard | null {
  if (name === 'request_profile_field') {
    const { key, label, reason } = result
    return typeof key === 'string' && typeof label === 'string' && typeof reason === 'string'
      ? { kind: 'field', key, label, reason, saved: false }
      : null
  }
  if (name === 'save_fact_drafts') {
    const setId = result.set_id
    const drafts = isRecord(result.set) ? result.set.drafts : undefined
    return Number.isInteger(setId) && Array.isArray(drafts) ? { kind: 'drafts', setId: setId as number, count: drafts.length } : null
  }
  return null
}

export interface AgentMessage {
  role: 'agent'
  text: string
  tools: string[]
  cards: ChatCard[]
  denials: string[]
  isError: boolean
  error: string | null
  stopped: boolean
  pending: boolean
  afterTool: boolean
}

export type ChatMessage = UserMessage | AgentMessage

export interface ChatState {
  messages: ChatMessage[]
  sessionId: string | null
  running: boolean
  opened: OpenedSession | null
  /** What the chat started with; its follow-ups send it so a Settings change mid-chat does not switch models. */
  run: RunChoice | null
}

export type ChatAction =
  | { type: 'send'; message: string }
  | { type: 'event'; event: AgentEvent }
  | { type: 'fail'; message: string }
  | { type: 'stopped' }
  | { type: 'end' }
  | { type: 'reset' }
  | { type: 'open-session'; session: OpenedSession }
  | { type: 'field-saved'; message: number; key: string }
  | { type: 'run'; run: RunChoice }

export const initialChat: ChatState = { messages: [], sessionId: null, running: false, opened: null, run: null }

const agentMessage = (): AgentMessage => ({
  role: 'agent', text: '', tools: [], cards: [], denials: [], isError: false, error: null, stopped: false, pending: true, afterTool: false,
})

function updateAgent(state: ChatState, update: (message: AgentMessage) => AgentMessage): ChatState {
  const last = state.messages.at(-1)
  const current = last?.role === 'agent' ? last : agentMessage()
  const head = last?.role === 'agent' ? state.messages.slice(0, -1) : state.messages
  return { ...state, messages: [...head, update(current)] }
}

const unique = (items: string[]) => [...new Set(items)]

function applyEvent(state: ChatState, event: AgentEvent): ChatState {
  switch (event.type) {
    case 'session':
      return { ...state, sessionId: event.sessionId }
    case 'text':
      return updateAgent(state, (message) => ({
        ...message,
        text: message.afterTool && message.text !== '' && !/\s$/.test(message.text) ? `${message.text}\n\n${event.text}` : message.text + event.text,
        afterTool: false,
      }))
    case 'tool':
      return updateAgent(state, (message) => ({ ...message, tools: unique([...message.tools, toolLabel(event.name)]), afterTool: true }))
    case 'tool_result': {
      const card = toChatCard(event.name, event.result)
      return card ? updateAgent(state, (message) => ({ ...message, cards: [...message.cards, card] })) : state
    }
    case 'done':
      return {
        ...updateAgent(state, (message) => ({
          ...message, denials: unique(event.denials.map(toolLabel)), isError: event.isError, pending: false,
        })),
        sessionId: event.sessionId ?? state.sessionId,
        running: false,
      }
    case 'error':
      return { ...updateAgent(state, (message) => ({ ...message, error: event.message, pending: false })), running: false }
  }
}

export function chatReducer(state: ChatState, action: ChatAction): ChatState {
  switch (action.type) {
    case 'send':
      return { ...state, running: true, messages: [...state.messages, { role: 'user', text: action.message }, agentMessage()] }
    case 'event':
      return applyEvent(state, action.event)
    case 'fail':
      return { ...updateAgent(state, (message) => ({ ...message, error: action.message, pending: false })), running: false }
    case 'stopped':
      return { ...updateAgent(state, (message) => ({ ...message, stopped: message.pending, pending: false })), running: false }
    case 'end':
      return state.running ? { ...updateAgent(state, (message) => ({ ...message, pending: false })), running: false } : state
    case 'reset':
      return initialChat
    case 'open-session':
      return state.running ? state : { ...initialChat, sessionId: action.session.id, opened: action.session }
    case 'run':
      return state.run?.model === action.run.model && state.run.effort === action.run.effort ? state : { ...state, run: action.run }
    case 'field-saved':
      return {
        ...state,
        messages: state.messages.map((message, index) => index === action.message && message.role === 'agent'
          ? { ...message, cards: message.cards.map((card) => (card.kind === 'field' && card.key === action.key ? { ...card, saved: true } : card)) }
          : message),
      }
  }
}

export const FACTS_CHAT_SCOPE = 'facts'
const CHAT_STORAGE_PREFIX = 'jobduck.agent-chat.'

export const chatStorageKey = (scope: string) => `${CHAT_STORAGE_PREFIX}${scope}`

const isCard = (value: unknown): value is ChatCard => isRecord(value) && (
  (value.kind === 'field' && typeof value.key === 'string' && typeof value.label === 'string' && typeof value.reason === 'string'
    && typeof value.saved === 'boolean')
  || (value.kind === 'drafts' && Number.isInteger(value.setId) && Number.isInteger(value.count)))

function restoredMessage(value: unknown): ChatMessage | null {
  if (!isRecord(value) || typeof value.text !== 'string') return null
  if (value.role === 'user') return { role: 'user', text: value.text }
  if (value.role !== 'agent') return null
  const pending = value.pending === true
  return {
    ...agentMessage(),
    text: value.text,
    tools: isStringArray(value.tools) ? value.tools : [],
    cards: Array.isArray(value.cards) ? value.cards.filter(isCard) : [],
    denials: isStringArray(value.denials) ? value.denials : [],
    isError: value.isError === true,
    error: typeof value.error === 'string' ? value.error : null,
    stopped: value.stopped === true || pending,
    pending: false,
  }
}

export function restoreChat(saved: string | null): ChatState {
  if (saved === null) return initialChat
  try {
    const value: unknown = JSON.parse(saved)
    if (!isRecord(value) || !Array.isArray(value.messages)) return initialChat
    const messages = value.messages.map(restoredMessage)
    if (messages.some((message) => message === null)) return initialChat
    const opened = isRecord(value.opened) && typeof value.opened.id === 'string' && typeof value.opened.title === 'string'
      ? { id: value.opened.id, title: value.opened.title }
      : null
    const run = isRecord(value.run) && typeof value.run.model === 'string' && typeof value.run.effort === 'string'
      ? { model: value.run.model, effort: value.run.effort }
      : null
    return {
      messages: messages as ChatMessage[],
      sessionId: typeof value.sessionId === 'string' ? value.sessionId : null,
      running: false,
      opened,
      run,
    }
  } catch {
    return initialChat
  }
}
