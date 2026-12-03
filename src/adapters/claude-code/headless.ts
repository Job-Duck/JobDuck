import type {
  BrowseCapability, BrowserOption, HeadlessField, HeadlessRequest, HeadlessResult, HeadlessRun, HeadlessSessionInit,
  HeadlessStopReason,
} from '../host-adapter'

export const CLAUDE_BINARY = 'claude'

export const CLAUDE_FLAGS = {
  print: '-p',
  outputFormat: '--output-format',
  verbose: '--verbose',
  strictToolServers: '--strict-mcp-config',
  toolServerConfig: '--mcp-config',
  settingSources: '--setting-sources',
  allowedTools: '--allowedTools',
  maxTurns: '--max-turns',
  maxCost: '--max-budget-usd',
  appendSystemPrompt: '--append-system-prompt',
  resume: '--resume',
  endOfOptions: '--',
} as const

export const CLAUDE_JSON_OUTPUT = 'json'
export const CLAUDE_ISOLATED_SETTING_SOURCES = 'project'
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
  tools: ['ToolSearch', ...CHROME_TOOLS.map((tool) => toolServerTool(CHROME_TOOL_SERVER, tool))],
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

function readInit(message: Message | undefined): HeadlessSessionInit | undefined {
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
  const init = readInit(messages.find((message) => message.type === 'system' && message.subtype === 'init'))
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
}
