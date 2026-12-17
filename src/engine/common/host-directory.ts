import type { Env } from './deps'

export interface HostLocation extends Pick<Env, 'userHome'> {
  workspace: string
  home: string
}

export interface RunChoiceOption {
  value: string
  label: string
}

/** What a host offers for a dashboard chat run; empty lists when it offers no choice. */
export interface HostRunChoices {
  models: readonly string[]
  efforts: readonly string[]
}

export interface HostSummary {
  id: string
  label: string
  canChat: boolean
  models: readonly RunChoiceOption[]
  efforts: readonly string[]
}

export interface MailServer {
  name: string
  status: string
}

/** What a host reports at session start, before the model's first turn: its tool servers with their status, and every tool's full name. */
export interface MailInit {
  servers: MailServer[]
  tools: string[]
}

export type MailAccess =
  | { ok: true; allowedTools: string[]; deniedTools: string[]; server: string }
  | { ok: false; detail: string }

export type SignInProblem = 'signed_out' | 'expiring'

/** What a finished headless run left to read for a sign-in problem: its stdout, its stderr alone and its exit code. */
export interface HostRunTrace {
  stdout: string
  stderr: string
  exitCode: number | null
}

export interface MailSortPrecheck {
  /** A run whose only purpose is the init line; the caller kills it as soon as readInit returns one, before the model's first turn. */
  argv(): string[]
  readInit(line: string): MailInit | null
}

export interface MailSortInput {
  prompt: string
  systemNote: string
  /** The tools mailAccess allowed; null when the host has no precheck and its own config decides. */
  allowedTools: string[] | null
  /** The tools mailAccess denied, which beat any allow rule in the user's own settings; null when the host has no precheck. */
  deniedTools: string[] | null
}

export interface MailSortOutput {
  text: string
  /** Every tool the host denied, by the host's full name for it. */
  denials: string[]
  /** The SORT_MAIL_JOBDUCK_TOOLS among the denials, by Job Duck's own name, each once. */
  deniedJobDuckTools: string[]
}

/** How a host runs the sort-mail skill headless; it never carries a permission-bypass flag. */
export interface MailSortPlan {
  connectGuide: { url: string; steps: string }
  precheck: MailSortPrecheck | null
  mailAccess(init: MailInit): MailAccess
  command(input: MailSortInput): { argv: string[]; stdin?: string }
  childEnv(parent: NodeJS.ProcessEnv): NodeJS.ProcessEnv
  readOutput(stdout: string): MailSortOutput
  signInProblem(trace: HostRunTrace): SignInProblem | null
  signInFix: string
}

/** How to read a host's run output for a sign-in problem, and the one fix to show for it. */
export interface HostSignIn {
  problem(trace: HostRunTrace): SignInProblem | null
  fix: string
}

export interface HostDirectory {
  ids: readonly [string, ...string[]]
  hosts: readonly HostSummary[]
  /** The model values and efforts a host offers; blank means the first host that can chat. */
  runChoices(hostId: string): HostRunChoices
  defaultHostId(location: HostLocation): string
  headlessArgv(hostId: string, prompt: string): string[]
  /** The host's sort-mail plan; null for an unknown host or one that cannot sort mail. */
  mailSort(hostId: string): MailSortPlan | null
  /** Reads any headless session's output for a sign-in problem; null for an unknown host. */
  signIn(hostId: string): HostSignIn | null
}

let provided: HostDirectory | undefined

export function provideHostDirectory(directory: HostDirectory): void {
  provided = directory
}

export function hostDirectory(): HostDirectory {
  if (!provided) {
    throw new Error('the host directory was not provided: call provideHostDirectory(HOST_DIRECTORY) from src/adapters/registry at the process entry before loading settings or schedules')
  }
  return provided
}
