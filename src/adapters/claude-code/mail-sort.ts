import type { BinaryIdentity } from '../../engine/common/binary'
import type { HostRunTrace, MailSortOutput } from '../../engine/common/host-directory'
import { SORT_MAIL_JOBDUCK_TOOLS } from '../../engine/mail/sort-mail'
import { isJobDuckToolServer, toolServerName } from '../common/tool-server'
import type { MailAccess, MailInit, MailSortRun, SignInProblem } from '../host-adapter'
import {
  CLAUDE_BINARY, CLAUDE_FLAGS, CLAUDE_NEVER_ASK_MODE, CLAUDE_STREAM_OUTPUT, CLAUDE_TOOL_SEARCH, claudeChildEnv, claudeStreamed, readClaudeInit,
} from './headless'

export const CLAUDE_MAIL_CONNECT_GUIDE = {
  url: 'https://code.claude.com/docs/en/mcp.md#use-mcp-servers-from-claude-ai',
  steps: 'Run claude in a terminal, type /mcp, then sign in to claude.ai Gmail.',
} as const

/** A `claude setup-token` token: no claude.ai connector loads under it, so a sort-mail child never carries it. */
export const CLAUDE_OAUTH_TOKEN_VAR = 'CLAUDE_CODE_OAUTH_TOKEN'

export const CLAUDE_CONNECTED_STATUS = 'connected'

export interface MailConnector {
  server: string
  /** Tool suffixes sorting needs, matched case-sensitively; nothing that sends, drafts, trashes, marks spam or deletes. */
  tools: readonly string[]
}

export const CLAUDE_GMAIL_CONNECTOR: MailConnector = {
  server: 'claude.ai Gmail',
  tools: ['search_threads', 'get_thread', 'list_labels', 'create_label', 'label_thread', 'unlabel_thread'],
}

export const CLAUDE_MAIL_CONNECTORS: readonly MailConnector[] = [CLAUDE_GMAIL_CONNECTOR]

// To confirm from a real run: the tool names Claude Code gives its subagent launcher.
export const CLAUDE_SUBAGENT_TOOLS = ['Agent', 'Task'] as const

// Unverified until the user's first real run: --tools takes built-in names only, and an unknown one may fail the run, so Task stays out.
export const CLAUDE_MAIL_BUILT_IN_TOOLS = ['Agent', CLAUDE_TOOL_SEARCH] as const

/** Built-ins denied outright, since the user's own settings load into the run and may allow them. */
export const CLAUDE_MAIL_DENIED_BUILTINS = ['Bash', 'Write', 'Edit', 'WebFetch'] as const

export const CLAUDE_PRECHECK_PROMPT = 'ok'

export const CLAUDE_SIGN_IN_FIX = 'Run claude auth login in a terminal, then try again.'

export const CLAUDE_SIGNED_OUT_PATTERNS: readonly RegExp[] = [
  /not logged in/i,
  /invalid api key/i,
  /(oauth|auth|access) token (has )?(expired|is invalid|was revoked)/i,
  /invalid (bearer|oauth|authentication) (token|credentials)/i,
  /please run \/login/i,
]

const CLAUDE_EXPIRY_WORDS = /\b(expires?|ends?|ending)\b[^\n]*\bon\b/i
const CLAUDE_EXPIRY_FIXES = /claude (auth login|setup-token)/i

/** The tool-server name as Claude Code writes it into tool names: every character outside [A-Za-z0-9_-] becomes `_`. */
export function claudeToolServerKey(server: string): string {
  return server.replace(/[^A-Za-z0-9_-]/g, '_')
}

const SERVER_TOOL_PREFIX = 'mcp__'
const connectorTool = (server: string, tool: string) => `${SERVER_TOOL_PREFIX}${claudeToolServerKey(server)}__${tool}`

/** Job Duck's own tools a sort-mail run calls, on the tool server `init` registers for the binary. */
export function claudeMailJobDuckTools(identity?: BinaryIdentity): string[] {
  const server = toolServerName(identity)
  return SORT_MAIL_JOBDUCK_TOOLS.map((tool) => connectorTool(server, tool))
}

function isJobDuckTool(name: string, tool: string): boolean {
  const suffix = `__${tool}`
  return name.startsWith(SERVER_TOOL_PREFIX) && name.endsWith(suffix)
    && isJobDuckToolServer(name.slice(SERVER_TOOL_PREFIX.length, -suffix.length))
}

export function claudeMailAccess(init: MailInit, connectors: readonly MailConnector[] = CLAUDE_MAIL_CONNECTORS): MailAccess {
  const listed = connectors.flatMap((connector) => {
    const server = init.servers.find((candidate) => candidate.name === connector.server)
    return server ? [{ connector, status: server.status }] : []
  })
  if (listed.length === 0) return { ok: false, detail: 'no mail connector' }
  const problems: string[] = []
  for (const { connector, status } of listed) {
    if (status !== CLAUDE_CONNECTED_STATUS) {
      problems.push(`${connector.server}: ${status}`)
      continue
    }
    const wanted = connector.tools.map((tool) => connectorTool(connector.server, tool))
    const missing = wanted.filter((name) => !init.tools.includes(name))
    if (missing.length === 0) {
      const prefix = connectorTool(connector.server, '')
      const deniedTools = [
        ...init.tools.filter((name) => name.startsWith(prefix) && !wanted.includes(name)),
        ...CLAUDE_MAIL_DENIED_BUILTINS,
      ]
      return { ok: true, allowedTools: wanted, deniedTools, server: connector.server }
    }
    problems.push(`${connector.server}: missing ${missing.join(', ')}`)
  }
  return { ok: false, detail: problems.join('; ') }
}

type Message = Record<string, unknown>

const isRecord = (value: unknown): value is Message =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function parseLine(line: string): Message | null {
  try {
    const data: unknown = JSON.parse(line)
    return isRecord(data) ? data : null
  } catch {
    return null
  }
}

export function readClaudeMailInit(line: string): MailInit | null {
  const data = parseLine(line)
  if (data?.type !== 'system' || data.subtype !== 'init') return null
  const tools = Array.isArray(data.tools) ? data.tools.filter((tool): tool is string => typeof tool === 'string') : []
  return { servers: readClaudeInit(data)?.mcpServers ?? [], tools }
}

function finalResultEvent(stdout: string): Message | undefined {
  return stdout.split(/\r?\n/).map(parseLine).filter((message): message is Message => message?.type === 'result').at(-1)
}

export function readClaudeMailOutput(stdout: string): MailSortOutput {
  const result = finalResultEvent(stdout)
  if (!result) return { text: '', denials: [], deniedJobDuckTools: [] }
  const denials = Array.isArray(result.permission_denials)
    ? result.permission_denials.flatMap((denial) => (isRecord(denial) && typeof denial.tool_name === 'string' ? [denial.tool_name] : []))
    : []
  const deniedJobDuckTools = SORT_MAIL_JOBDUCK_TOOLS.filter((tool) => denials.some((name) => isJobDuckTool(name, tool)))
  return { text: typeof result.result === 'string' ? result.result : '', denials, deniedJobDuckTools }
}

function errorResultText(stdout: string): string {
  const result = finalResultEvent(stdout)
  return result?.is_error === true && typeof result.result === 'string' ? result.result : ''
}

const holdsJsonEvent = (stdout: string) => stdout.split(/\r?\n/).some((line) => parseLine(line) !== null)

/** A plain-text run's stdout is its own reply, which may quote the phrase, so it counts only when the run failed. */
function failedPlainTextOutput(trace: HostRunTrace): string {
  return trace.exitCode !== 0 && !holdsJsonEvent(trace.stdout) ? trace.stdout : ''
}

/**
 * Reads stderr, the final result event only when it is an error, and a failed plain-text run's stdout: a stream-json
 * run's assistant, user and tool messages may quote email bodies. A non-zero exit alone is a crash or a timeout as
 * often as a sign-in problem, so it decides nothing.
 */
export function claudeSignInProblem(trace: HostRunTrace): SignInProblem | null {
  const signedOut = (text: string) => CLAUDE_SIGNED_OUT_PATTERNS.some((pattern) => pattern.test(text))
  if ([trace.stderr, errorResultText(trace.stdout), failedPlainTextOutput(trace)].some(signedOut)) return 'signed_out'
  const expiring = trace.stderr.split(/\r?\n/).some((line) => CLAUDE_EXPIRY_WORDS.test(line) && CLAUDE_EXPIRY_FIXES.test(line))
  return expiring ? 'expiring' : null
}

export function claudeMailChildEnv(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = claudeChildEnv(parent)
  delete env[CLAUDE_OAUTH_TOKEN_VAR]
  return env
}

function beforeEndOfOptions(argv: string[], options: string[]): string[] {
  const end = argv.indexOf(CLAUDE_FLAGS.endOfOptions)
  return end === -1 ? [...argv, ...options] : [...argv.slice(0, end), ...options, ...argv.slice(end)]
}

export const claudeMailSort: MailSortRun = {
  connectGuide: CLAUDE_MAIL_CONNECT_GUIDE,
  precheck: {
    argv: () => [
      CLAUDE_BINARY, CLAUDE_FLAGS.print, CLAUDE_FLAGS.outputFormat, CLAUDE_STREAM_OUTPUT, CLAUDE_FLAGS.verbose,
      CLAUDE_FLAGS.permissionMode, CLAUDE_NEVER_ASK_MODE, CLAUDE_FLAGS.endOfOptions, CLAUDE_PRECHECK_PROMPT,
    ],
    readInit: readClaudeMailInit,
  },
  mailAccess: (init) => claudeMailAccess(init),
  command: ({ prompt, systemNote, allowedTools, deniedTools }) => {
    const { argv, stdin } = claudeStreamed.command({
      prompt,
      promptOnStdin: true,
      modelTier: 'small',
      neverAsk: true,
      builtInTools: [...CLAUDE_MAIL_BUILT_IN_TOOLS],
      allowedTools: [...(allowedTools ?? []), ...claudeMailJobDuckTools(), ...CLAUDE_SUBAGENT_TOOLS, CLAUDE_TOOL_SEARCH],
      systemNote,
    })
    const denied = deniedTools === null || deniedTools.length === 0 ? [] : [CLAUDE_FLAGS.disallowedTools, deniedTools.join(',')]
    return { argv: beforeEndOfOptions(argv, denied), ...(stdin === undefined ? {} : { stdin }) }
  },
  childEnv: claudeMailChildEnv,
  readOutput: readClaudeMailOutput,
  signInProblem: claudeSignInProblem,
  signInFix: CLAUDE_SIGN_IN_FIX,
}
