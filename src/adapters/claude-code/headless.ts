import type {
  BrowseCapability, BrowserOption, HeadlessField, HeadlessRequest, HeadlessResult, HeadlessRun, HeadlessSessionInit,
  HeadlessStopReason, SessionEvent, StreamedField, StreamedRequest, StreamedRun,
} from '../host-adapter'
import { CLAUDE_MODELS } from './models'

export const CLAUDE_BINARY = 'claude'

export const CLAUDE_FLAGS = {
  print: '-p',
  outputFormat: '--output-format',
  verbose: '--verbose',
  strictToolServers: '--strict-mcp-config',
  toolServerConfig: '--mcp-config',
  settingSources: '--setting-sources',
  allowedTools: '--allowedTools',
  disallowedTools: '--disallowedTools',
  maxTurns: '--max-turns',
  maxCost: '--max-budget-usd',
  appendSystemPrompt: '--append-system-prompt',
  resume: '--resume',
  endOfOptions: '--',
  includePartialMessages: '--include-partial-messages',
  model: '--model',
  effort: '--effort',
  permissionMode: '--permission-mode',
  tools: '--tools',
} as const

export const CLAUDE_JSON_OUTPUT = 'json'
export const CLAUDE_STREAM_OUTPUT = 'stream-json'
export const CLAUDE_NEVER_ASK_MODE = 'dontAsk'
export const CLAUDE_ISOLATED_SETTING_SOURCES = 'project'
/** Variables a running Claude Code session sets for its children; a spawned run that kept them would record that session's entry point. */
export const CLAUDE_PARENT_SESSION_VARS = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'] as const

export function claudeChildEnv(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...parent }
  for (const name of CLAUDE_PARENT_SESSION_VARS) delete env[name]
  return env
}

/** Loads the schemas of deferred tool-server tools; grants no tool by itself. */
export const CLAUDE_TOOL_SEARCH = 'ToolSearch'

export const CLAUDE_FILE_TOOLS = ['Read', 'Write', 'Edit', 'Glob'] as const
export const CLAUDE_COST_CAP_SUBTYPE = 'error_max_budget_usd'
export const CLAUDE_TURN_LIMIT_SUBTYPE = 'error_max_turns'

const toolServerTool = (server: string, tool: string) => `mcp__${server}__${tool}`

interface ClaudeBrowserOption extends BrowserOption {
  argv: readonly string[]
  systemNote: string
}

const CHROME_TOOL_SERVER = 'claude-in-chrome'
const CHROME_TOOLS = [
  'tabs_context_mcp', 'tabs_create_mcp', 'navigate', 'get_page_text', 'read_page', 'find', 'form_input', 'computer',
  'file_upload', 'tabs_close_mcp',
]

export const CLAUDE_CHROME: ClaudeBrowserOption = {
  id: 'chrome',
  argv: ['--chrome'],
  tools: [CLAUDE_TOOL_SEARCH, ...CHROME_TOOLS.map((tool) => toolServerTool(CHROME_TOOL_SERVER, tool))],
  systemNote: [
    "The browser is the user's own Chrome, which they keep using for other things.",
    'Work only in tabs you create with tabs_create_mcp in this session; never read, switch to, navigate or close any other tab.',
    'Never sign out of, sign in to, or change any account the user is signed in to.',
    'Close every tab you created with tabs_close_mcp before you give your final answer.',
  ].join(' '),
}

const CLAUDE_BROWSERS: readonly ClaudeBrowserOption[] = [CLAUDE_CHROME]

export const CLAUDE_BROWSE: BrowseCapability = { defaultOption: CLAUDE_CHROME.id, options: CLAUDE_BROWSERS }

const ALL_FIELDS: readonly HeadlessField[] = [
  'prompt', 'allowedTools', 'maxTurns', 'timeoutMs', 'maxCostUsd', 'toolServerConfigPath', 'isolateSettings', 'systemNote',
  'resumeSessionId', 'browser', 'structuredResult',
]

function claudeOptions(request: HeadlessRequest): string[] {
  const browser = CLAUDE_BROWSERS.find((option) => option.id === request.browser)
  const notes = [request.systemNote, browser?.systemNote].filter((note): note is string => note !== undefined)
  return [
    ...(request.structuredResult ? [CLAUDE_FLAGS.outputFormat, CLAUDE_JSON_OUTPUT, CLAUDE_FLAGS.verbose] : []),
    ...(request.toolServerConfigPath === undefined
      ? []
      : [CLAUDE_FLAGS.strictToolServers, CLAUDE_FLAGS.toolServerConfig, request.toolServerConfigPath]),
    ...(request.isolateSettings ? [CLAUDE_FLAGS.settingSources, CLAUDE_ISOLATED_SETTING_SOURCES] : []),
    ...(request.allowedTools === undefined ? [] : [CLAUDE_FLAGS.allowedTools, request.allowedTools.join(',')]),
    ...(request.maxTurns === undefined ? [] : [CLAUDE_FLAGS.maxTurns, String(request.maxTurns)]),
    ...(request.maxCostUsd === undefined ? [] : [CLAUDE_FLAGS.maxCost, String(request.maxCostUsd)]),
    ...(notes.length === 0 ? [] : [CLAUDE_FLAGS.appendSystemPrompt, notes.join(' ')]),
    ...(browser?.argv ?? []),
    ...(request.resumeSessionId === undefined ? [] : [CLAUDE_FLAGS.resume, request.resumeSessionId]),
  ]
}

type Message = Record<string, unknown>

const OUTPUT_EXCERPT_CHARS = 500

const asString = (value: unknown) => typeof value === 'string' ? value : ''
const asNumber = (value: unknown) => typeof value === 'number' ? value : 0

export function readClaudeInit(message: Message | undefined): HeadlessSessionInit | undefined {
  if (!message) return undefined
  const skills = Array.isArray(message.skills) ? message.skills.map(String) : []
  const servers = Array.isArray(message.mcp_servers) ? message.mcp_servers as Message[] : []
  return { skills, mcpServers: servers.map((server) => ({ name: asString(server.name), status: asString(server.status) })) }
}

function stopReason(subtype: string, isError: boolean): HeadlessStopReason {
  if (subtype === CLAUDE_COST_CAP_SUBTYPE) return 'cost_cap'
  if (subtype === CLAUDE_TURN_LIMIT_SUBTYPE) return 'turn_limit'
  return isError ? 'error' : 'completed'
}

export function readClaudeResult(stdout: string): HeadlessResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    throw new Error(`the host did not print JSON: ${stdout.slice(0, OUTPUT_EXCERPT_CHARS)}`)
  }
  const messages = (Array.isArray(parsed) ? parsed : [parsed]) as Message[]
  const result = [...messages].reverse().find((message) => message.type === 'result')
  if (!result) throw new Error('the host printed no result message')
  const init = readClaudeInit(messages.find((message) => message.type === 'system' && message.subtype === 'init'))
  const isError = result.is_error === true
  return {
    sessionId: asString(result.session_id),
    resultText: asString(result.result),
    costUsd: asNumber(result.total_cost_usd),
    numTurns: asNumber(result.num_turns),
    isError,
    stopReason: stopReason(asString(result.subtype), isError),
    ...(init ? { init } : {}),
  }
}

const STREAMED_FIELDS: readonly StreamedField[] = [
  'prompt', 'promptOnStdin', 'timeoutMs', 'modelTier', 'model', 'effort', 'neverAsk', 'isolateSettings', 'toolServers', 'builtInTools', 'allowedTools',
  'systemNote', 'resumeSessionId',
]

function modelOptions(request: StreamedRequest): string[] {
  if (request.model !== undefined) return [CLAUDE_FLAGS.model, request.model]
  return request.modelTier === undefined ? [] : [CLAUDE_FLAGS.model, CLAUDE_MODELS[request.modelTier]]
}

function streamedOptions(request: StreamedRequest): string[] {
  return [
    CLAUDE_FLAGS.outputFormat, CLAUDE_STREAM_OUTPUT, CLAUDE_FLAGS.verbose, CLAUDE_FLAGS.includePartialMessages,
    ...modelOptions(request),
    ...(request.effort === undefined ? [] : [CLAUDE_FLAGS.effort, request.effort]),
    ...(request.neverAsk ? [CLAUDE_FLAGS.permissionMode, CLAUDE_NEVER_ASK_MODE] : []),
    ...(request.isolateSettings ? [CLAUDE_FLAGS.settingSources, CLAUDE_ISOLATED_SETTING_SOURCES] : []),
    ...(request.toolServers === undefined
      ? []
      : [CLAUDE_FLAGS.strictToolServers, CLAUDE_FLAGS.toolServerConfig, JSON.stringify({ mcpServers: request.toolServers })]),
    ...(request.builtInTools === undefined ? [] : [CLAUDE_FLAGS.tools, request.builtInTools.join(',')]),
    ...(request.allowedTools === undefined ? [] : [CLAUDE_FLAGS.allowedTools, request.allowedTools.join(',')]),
    ...(request.systemNote === undefined ? [] : [CLAUDE_FLAGS.appendSystemPrompt, request.systemNote]),
    ...(request.resumeSessionId === undefined ? [] : [CLAUDE_FLAGS.resume, request.resumeSessionId]),
  ]
}

const isRecord = (value: unknown): value is Message =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap((part) => (isRecord(part) && part.type === 'text' && typeof part.text === 'string' ? [part.text] : [])).join('')
}

export function readClaudeStreamLine(line: string, toolServer: string): SessionEvent[] | null {
  let data: unknown
  try {
    data = JSON.parse(line)
  } catch {
    return null
  }
  if (!isRecord(data)) return null
  const prefix = toolServerTool(toolServer, '')
  const bareTool = (name: string) => (name.startsWith(prefix) ? name.slice(prefix.length) : name)
  switch (data.type) {
    case 'system':
      return data.subtype === 'init' && typeof data.session_id === 'string' ? [{ type: 'session', sessionId: data.session_id }] : null
    case 'stream_event': {
      const event = data.event
      if (!isRecord(event) || event.type !== 'content_block_delta' || !isRecord(event.delta)) return null
      const { delta } = event
      return delta.type === 'text_delta' && typeof delta.text === 'string' ? [{ type: 'text', text: delta.text }] : null
    }
    case 'assistant': {
      const content = isRecord(data.message) && Array.isArray(data.message.content) ? data.message.content : []
      const tools = content.flatMap((block): SessionEvent[] =>
        isRecord(block) && block.type === 'tool_use' && typeof block.name === 'string'
          ? [{ type: 'tool', name: bareTool(block.name), ...(typeof block.id === 'string' ? { id: block.id } : {}) }]
          : [])
      return tools.length > 0 ? tools : null
    }
    case 'user': {
      const content = isRecord(data.message) && Array.isArray(data.message.content) ? data.message.content : []
      const outputs = content.flatMap((block): SessionEvent[] =>
        isRecord(block) && block.type === 'tool_result' && typeof block.tool_use_id === 'string'
          ? [{ type: 'tool_output', id: block.tool_use_id, isError: block.is_error === true, text: toolResultText(block.content) }]
          : [])
      return outputs.length > 0 ? outputs : null
    }
    case 'result': {
      const denials = Array.isArray(data.permission_denials)
        ? data.permission_denials.flatMap((denial) => (isRecord(denial) && typeof denial.tool_name === 'string' ? [bareTool(denial.tool_name)] : []))
        : []
      return [{ type: 'done', sessionId: typeof data.session_id === 'string' ? data.session_id : null, denials, isError: data.is_error === true }]
    }
    default:
      return null
  }
}

export const claudeStreamed: StreamedRun = {
  binary: CLAUDE_BINARY,
  supports: STREAMED_FIELDS,
  command: (request) => ({
    argv: [
      CLAUDE_BINARY, CLAUDE_FLAGS.print, ...streamedOptions(request),
      ...(request.promptOnStdin ? [] : [CLAUDE_FLAGS.endOfOptions, request.prompt]),
    ],
    ...(request.promptOnStdin ? { stdin: request.prompt } : {}),
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
  }),
  readLine: readClaudeStreamLine,
  childEnv: claudeChildEnv,
}

export const claudeHeadless: HeadlessRun = {
  supports: ALL_FIELDS,
  command: (request) => {
    const options = claudeOptions(request)
    return {
      argv: [
        CLAUDE_BINARY, CLAUDE_FLAGS.print, ...options, ...(options.length === 0 ? [] : [CLAUDE_FLAGS.endOfOptions]), request.prompt,
      ],
      ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    }
  },
  readResult: readClaudeResult,
  toolNames: { toolServer: toolServerTool, files: CLAUDE_FILE_TOOLS },
  streamed: claudeStreamed,
}
