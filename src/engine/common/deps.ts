import type { FetchLike } from './fetch'

export type LookupLike = (hostname: string) => Promise<{ address: string; family: number }[]>

export interface Env {
  userHome?: string
  pathEnv?: string
  platform?: NodeJS.Platform
  env?: Record<string, string | undefined>
  now?: () => Date
}

export interface NetDeps {
  fetch?: FetchLike
  lookup?: LookupLike
  sleep?: (ms: number) => Promise<void>
}
