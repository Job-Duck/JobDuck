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

/** argv that runs the host non-interactively on one prompt, within the user's own permission settings (never a bypass flag). */
export type HeadlessCommand = (prompt: string) => string[]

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
  headless: HeadlessCommand
  whatIsLeft(ctx: HostContext): UserStep[]
}
