import { TOOL_NAMES } from '../../src/mcp/tools'
import type { BrowserAdapter } from './browsers'
import type { TotalBudget } from './budget'
import { HOST_BINARY, HOST_BUDGET_EXCEEDED_SUBTYPE, MCP_SERVER_NAME, SANDBOX_FILE_TOOLS, SANDBOX_SETTING_SOURCES } from './settings'

export interface HostLimits {
  maxTurns: number
  maxBudgetUsd: number
}

export interface HostInvocation extends HostLimits {
  prompt: string
  mcpConfigPath: string
  browser: BrowserAdapter
  resumeSessionId?: string
}

export interface HostInit {
  skills: string[]
  mcpServers: Array<{ name: string; status: string }>
}

export interface TurnResult {
  sessionId: string
  resultText: string
  costUsd: number
  numTurns: number
  isError: boolean
  subtype: string
  init?: HostInit
}

export interface SpawnResult {
  exitCode: number
  stdout: string
  stderr: string
}

export type Spawn = (argv: string[], options: { cwd: string; env: Record<string, string | undefined> }) => Promise<SpawnResult>

export const jobduckTools = () => TOOL_NAMES.map((name) => `mcp__${MCP_SERVER_NAME}__${name}`)

export function allowedTools(browser: BrowserAdapter): string[] {
  return [...jobduckTools(), ...browser.allowedTools, ...SANDBOX_FILE_TOOLS]
}

export function hostArgv(invocation: HostInvocation): string[] {
  return [
    HOST_BINARY, '-p',
    '--output-format', 'json', '--verbose',
    '--strict-mcp-config', '--mcp-config', invocation.mcpConfigPath,
    '--setting-sources', SANDBOX_SETTING_SOURCES,
    '--allowedTools', allowedTools(invocation.browser).join(','),
    '--max-turns', String(invocation.maxTurns),
    '--max-budget-usd', String(invocation.maxBudgetUsd),
    '--append-system-prompt', invocation.browser.systemNote,
    ...invocation.browser.hostArgs,
    ...(invocation.resumeSessionId === undefined ? [] : ['--resume', invocation.resumeSessionId]),
    '--', invocation.prompt,
  ]
}

type Message = Record<string, unknown>

const OUTPUT_EXCERPT_CHARS = 500

const asString = (value: unknown) => typeof value === 'string' ? value : ''
const asNumber = (value: unknown) => typeof value === 'number' ? value : 0

function readInit(message: Message | undefined): HostInit | undefined {
  if (!message) return undefined
  const skills = Array.isArray(message.skills) ? message.skills.map(String) : []
  const servers = Array.isArray(message.mcp_servers) ? message.mcp_servers as Message[] : []
  return { skills, mcpServers: servers.map((server) => ({ name: asString(server.name), status: asString(server.status) })) }
}

export function parseHostOutput(stdout: string): TurnResult {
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
  return {
    sessionId: asString(result.session_id),
    resultText: asString(result.result),
    costUsd: asNumber(result.total_cost_usd),
    numTurns: asNumber(result.num_turns),
    isError: result.is_error === true,
    subtype: asString(result.subtype),
    ...(init ? { init } : {}),
  }
}

export interface ConversationOptions extends HostLimits {
  turns: string[]
  workspace: string
  home: string
  mcpConfigPath: string
  browser: BrowserAdapter
  spawn: Spawn
  env?: Record<string, string | undefined>
  hostEnv?: Record<string, string>
  unsetEnv?: string[]
  budget?: TotalBudget
}

export interface Conversation {
  turns: TurnResult[]
  stoppedByBudget: boolean
}

function hostProcessEnv(options: ConversationOptions): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...(options.env ?? process.env), ...options.hostEnv, JOBDUCK_HOME: options.home }
  for (const name of options.unsetEnv ?? []) delete env[name]
  return env
}

export async function runConversation(options: ConversationOptions): Promise<Conversation> {
  const turns: TurnResult[] = []
  for (const prompt of options.turns) {
    const callBudgetUsd = options.budget ? options.budget.callCapUsd(options.maxBudgetUsd) : options.maxBudgetUsd
    if (callBudgetUsd <= 0) return { turns, stoppedByBudget: true }
    const previous = turns.at(-1)
    const argv = hostArgv({
      prompt, mcpConfigPath: options.mcpConfigPath, browser: options.browser,
      maxTurns: options.maxTurns, maxBudgetUsd: callBudgetUsd,
      ...(previous ? { resumeSessionId: previous.sessionId } : {}),
    })
    const output = await options.spawn(argv, { cwd: options.workspace, env: hostProcessEnv(options) })
    if (output.stdout.trim() === '') {
      throw new Error(`the host exited ${output.exitCode} with no output: ${output.stderr.trim().slice(0, OUTPUT_EXCERPT_CHARS)}`)
    }
    const turn = parseHostOutput(output.stdout)
    turns.push(turn)
    options.budget?.spend(turn.costUsd)
    if (turn.subtype === HOST_BUDGET_EXCEEDED_SUBTYPE) return { turns, stoppedByBudget: true }
    if (turn.sessionId === '') break
  }
  return { turns, stoppedByBudget: false }
}

export const bunSpawn: Spawn = async (argv, { cwd, env }) => {
  const child = Bun.spawn(argv, { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ])
  return { exitCode, stdout, stderr }
}
