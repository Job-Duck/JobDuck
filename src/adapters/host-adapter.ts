import type { BinaryIdentity } from '../engine/common/binary'
import type { MailSortPlan } from '../engine/common/host-directory'
import type { Env } from '../engine/common/deps'
import type { ManagedText } from '../engine/common/managed'
import type { McpServerEntry } from './common/tool-server'

export interface HostContext extends Pick<Env, 'userHome' | 'pathEnv'> {
  workspace: string
  home: string
  dryRun: boolean
  binary?: BinaryIdentity
}

export interface FileChange {
  path: string
  before: string | null
  after: string
  diff: string
  /** The user changed this managed file: it is kept, and the new text waits for the agent to merge it. */
  pendingMerge?: boolean
}

export type ModelTier = 'small' | 'medium' | 'large'
export type ModelTiers = Readonly<Record<ModelTier, string>>

/** A model the user may pick for a run: the value the host's command takes, and the name the dashboard shows. */
export interface ModelChoice {
  value: string
  label: string
}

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

export interface StreamedRequest extends HeadlessRequest {
  modelTier?: ModelTier
  /** One of the adapter's modelChoices values; wins over modelTier. */
  model?: string
  /** One of the adapter's efforts. */
  effort?: string
  builtInTools?: readonly string[]
  neverAsk?: boolean
  promptOnStdin?: boolean
  toolServers?: Readonly<Record<string, McpServerEntry>>
}

export type StreamedField = keyof StreamedRequest

/** argv that runs the host non-interactively, within the user's own permission settings (never a bypass flag); the caller's spawn enforces timeoutMs. */
export interface HeadlessCommand {
  argv: string[]
  stdin?: string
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

export type SessionEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; id?: string }
  | { type: 'tool_output'; id: string; isError: boolean; text: string }
  | { type: 'done'; sessionId: string | null; denials: string[]; isError: boolean }

export interface StreamedRun {
  binary: string
  supports: readonly StreamedField[]
  command(request: StreamedRequest): HeadlessCommand
  readLine(line: string, toolServer: string): SessionEvent[] | null
  /** The environment the host runs with, from the one the caller would pass it. */
  childEnv?(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv
}

export interface HeadlessRun {
  supports: readonly HeadlessField[]
  /** Called only with fields listed in supports. */
  command(request: HeadlessRequest): HeadlessCommand
  readResult: ((stdout: string) => HeadlessResult) | null
  toolNames: HeadlessToolNames | null
  streamed: StreamedRun | null
}

export type { MailAccess, MailInit, MailServer, MailSortInput, MailSortPrecheck, SignInProblem } from '../engine/common/host-directory'

/** The engine's MailSortPlan, which a host adapter implements; one shape, defined where the engine reads it. */
export type MailSortRun = MailSortPlan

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
  /** The files register installs that Job Duck keeps up to date: skill copies and the AGENTS.md block. */
  managedFiles(ctx: HostContext): ManagedText[]
  /** Removes only the tool-server entry named for ctx's binary; every other entry stays. */
  unregister(ctx: HostContext): FileChange[]
}

export interface UserStep {
  text: string
  atInstall: boolean
}

export type SessionEntryPoint = 'terminal' | 'desktop' | 'dashboard' | 'other'

export interface HostSession {
  id: string
  title: string
  entryPoint: SessionEntryPoint
  updatedAt: string
}

/** Read-only access to the host's session files; listSessions reads through nothing else. */
export interface SessionFiles {
  realpath(path: string): string
  list(dir: string): string[]
  mtimeMs(path: string): number | null
  readHead(path: string, maxBytes: number): string
}

export interface SessionListOptions {
  limit?: number
  userHome?: string
  files?: SessionFiles
}

export interface HostAdapter<Id extends string = string> {
  id: Id
  label: string
  detect(ctx: HostContext): boolean
  install: HostInstall
  models: ModelTiers | null
  /** The models a user may pick for a streamed run; absent when the host offers no choice. */
  modelChoices?: readonly ModelChoice[]
  /** The reasoning effort levels a user may pick for a streamed run; absent when the host offers no choice. */
  efforts?: readonly string[]
  capabilities: readonly Capability[]
  browse: BrowseCapability | null
  headless: HeadlessRun
  /** On the adapter rather than on HeadlessRun: it bundles a precheck, mail access and sign-in reading that span more than one command. */
  mailSort?: MailSortRun | null
  whatIsLeft(ctx: HostContext): UserStep[]
  /** The one-line shell command that reopens a session interactively in the workspace, quoted for the platform's shell. */
  resumeCommand?(sessionId: string, workspace: string, platform?: NodeJS.Platform): string
  /** The host's recent sessions for the workspace, newest first; reads only file metadata and each file's head. */
  listSessions?(workspace: string, options?: SessionListOptions): HostSession[]
}
