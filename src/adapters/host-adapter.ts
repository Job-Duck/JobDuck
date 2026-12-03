export interface HostContext {
  workspace: string
  home: string
  userHome?: string
  pathEnv?: string
  dryRun: boolean
}

export interface FileChange {
  path: string
  before: string | null
  after: string
  diff: string
}

export type ModelTier = 'small' | 'medium' | 'large'
export type ModelTiers = Readonly<Record<ModelTier, string>>

export type Capability = 'browse' | 'mail' | 'headless' | 'ask'

export interface HeadlessRequest {
  prompt: string
  allowedTools?: readonly string[]
  maxTurns?: number
  timeoutMs?: number
  maxCostUsd?: number
  toolServerConfigPath?: string
  isolateSettings?: boolean
  systemNote?: string
  resumeSessionId?: string
  browser?: string
  structuredResult?: boolean
}

export type HeadlessField = keyof HeadlessRequest

/** argv that runs the host non-interactively, within the user's own permission settings (never a bypass flag); the caller's spawn enforces timeoutMs. */
export interface HeadlessCommand {
  argv: string[]
  timeoutMs?: number
}

export type HeadlessStopReason = 'completed' | 'cost_cap' | 'turn_limit' | 'error'

export interface HeadlessSessionInit {
  skills: string[]
  mcpServers: Array<{ name: string; status: string }>
}

export interface HeadlessResult {
  sessionId: string
  resultText: string
  costUsd: number
  numTurns: number
  isError: boolean
  stopReason: HeadlessStopReason
  init?: HeadlessSessionInit
}

export interface HeadlessToolNames {
  toolServer(server: string, tool: string): string
  files: readonly string[]
}

export interface HeadlessRun {
  supports: readonly HeadlessField[]
  /** Called only with fields listed in supports. */
  command(request: HeadlessRequest): HeadlessCommand
  readResult: ((stdout: string) => HeadlessResult) | null
  toolNames: HeadlessToolNames | null
}

export interface BrowserOption {
  id: string
  tools: readonly string[]
}

export interface BrowseCapability {
  defaultOption: string
  options: readonly BrowserOption[]
}

export interface HostInstall {
  configPath(ctx: HostContext): string
  isRegistered(ctx: HostContext): boolean
  register(ctx: HostContext): FileChange[]
}

export interface UserStep {
  text: string
  atInstall: boolean
}

export interface HostAdapter<Id extends string = string> {
  id: Id
  label: string
  detect(ctx: HostContext): boolean
  install: HostInstall
  models: ModelTiers | null
  capabilities: readonly Capability[]
  browse: BrowseCapability | null
  headless: HeadlessRun
  whatIsLeft(ctx: HostContext): UserStep[]
}
