import { headlessCommand } from '../../src/adapters/headless'
import type { HeadlessField, HeadlessRequest, HeadlessResult, HostAdapter } from '../../src/adapters/host-adapter'
import { TOOL_NAMES } from '../../src/mcp/tools'
import type { TotalBudget } from './budget'
import { MCP_SERVER_NAME } from './settings'

export interface HostLimits {
  maxTurns: number
  maxBudgetUsd: number
}

/** Tools of servers besides jobduck's that a case's mcp.json adds, by server name. */
export type ExtraToolServers = Readonly<Record<string, readonly string[]>>

export interface HostInvocation extends HostLimits {
  prompt: string
  mcpConfigPath: string
  browser?: string
  resumeSessionId?: string
  extraToolServers?: ExtraToolServers
}

export type TurnResult = HeadlessResult

export interface SpawnResult {
  exitCode: number
  stdout: string
  stderr: string
}

export type Spawn = (argv: string[], options: { cwd: string; env: Record<string, string | undefined> }) => Promise<SpawnResult>

export const EVAL_CAPABILITIES = ['headless', 'browse'] as const

const STRUCTURED_RESULT: HeadlessField = 'structuredResult'
const ALLOWED_TOOLS: HeadlessField = 'allowedTools'

export function allowedTools(
  adapter: HostAdapter, browser: string | undefined, extraToolServers: ExtraToolServers = {},
): string[] | undefined {
  const names = adapter.headless.toolNames
  if (names === null) return undefined
  const browserTools = adapter.browse?.options.find((option) => option.id === browser)?.tools ?? []
  const extra = Object.entries(extraToolServers).flatMap(([server, tools]) => tools.map((tool) => names.toolServer(server, tool)))
  return [...TOOL_NAMES.map((tool) => names.toolServer(MCP_SERVER_NAME, tool)), ...extra, ...browserTools, ...names.files]
}

export function evalRequest(adapter: HostAdapter, invocation: HostInvocation): HeadlessRequest {
  const tools = allowedTools(adapter, invocation.browser, invocation.extraToolServers)
  return {
    prompt: invocation.prompt,
    structuredResult: true,
    toolServerConfigPath: invocation.mcpConfigPath,
    isolateSettings: true,
    maxTurns: invocation.maxTurns,
    maxCostUsd: invocation.maxBudgetUsd,
    ...(tools === undefined ? {} : { allowedTools: tools }),
    ...(invocation.browser === undefined ? {} : { browser: invocation.browser }),
    ...(invocation.resumeSessionId === undefined ? {} : { resumeSessionId: invocation.resumeSessionId }),
  }
}

const unsupportedMessage = (adapter: HostAdapter, fields: readonly string[]) =>
  `${adapter.label} cannot run this headless session: it does not support ${fields.join(', ')}`

export function hostArgv(adapter: HostAdapter, invocation: HostInvocation): string[] {
  const built = headlessCommand(adapter, evalRequest(adapter, invocation))
  if (!built.ok) throw new Error(unsupportedMessage(adapter, built.unsupported))
  return built.command.argv
}

export function parseHostOutput(adapter: HostAdapter, stdout: string): TurnResult {
  if (adapter.headless.readResult === null) throw new Error(unsupportedMessage(adapter, [STRUCTURED_RESULT]))
  return adapter.headless.readResult(stdout)
}

export function missingForCase(adapter: HostAdapter, turnCount: number, browser: string | undefined): string[] {
  const missingCapabilities = EVAL_CAPABILITIES.filter((capability) => !adapter.capabilities.includes(capability))
  const probe = evalRequest(adapter, {
    prompt: '', mcpConfigPath: '', maxTurns: 1, maxBudgetUsd: 1,
    ...(browser === undefined ? {} : { browser }),
    ...(turnCount > 1 ? { resumeSessionId: '' } : {}),
  })
  const built = headlessCommand(adapter, probe)
  return [...new Set<string>([
    ...missingCapabilities,
    ...(built.ok ? [] : built.unsupported),
    ...(adapter.headless.toolNames === null ? [ALLOWED_TOOLS] : []),
    ...(adapter.headless.readResult === null ? [STRUCTURED_RESULT] : []),
  ])]
}

const OUTPUT_EXCERPT_CHARS = 500

export interface ConversationOptions extends HostLimits {
  turns: string[]
  workspace: string
  home: string
  mcpConfigPath: string
  adapter: HostAdapter
  browser?: string
  spawn: Spawn
  env?: Record<string, string | undefined>
  hostEnv?: Record<string, string>
  unsetEnv?: string[]
  budget?: TotalBudget
  extraToolServers?: ExtraToolServers
  beforeTurn?: (index: number) => void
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
  for (const [index, prompt] of options.turns.entries()) {
    options.beforeTurn?.(index)
    const callBudgetUsd = options.budget ? options.budget.callCapUsd(options.maxBudgetUsd) : options.maxBudgetUsd
    if (callBudgetUsd <= 0) return { turns, stoppedByBudget: true }
    const previous = turns.at(-1)
    const argv = hostArgv(options.adapter, {
      prompt, mcpConfigPath: options.mcpConfigPath, maxTurns: options.maxTurns, maxBudgetUsd: callBudgetUsd,
      ...(options.browser === undefined ? {} : { browser: options.browser }),
      ...(previous ? { resumeSessionId: previous.sessionId } : {}),
      ...(options.extraToolServers ? { extraToolServers: options.extraToolServers } : {}),
    })
    const output = await options.spawn(argv, { cwd: options.workspace, env: hostProcessEnv(options) })
    if (output.stdout.trim() === '') {
      throw new Error(`the host exited ${output.exitCode} with no output: ${output.stderr.trim().slice(0, OUTPUT_EXCERPT_CHARS)}`)
    }
    const turn = parseHostOutput(options.adapter, output.stdout)
    turns.push(turn)
    options.budget?.spend(turn.costUsd)
    if (turn.stopReason === 'cost_cap') return { turns, stoppedByBudget: true }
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
