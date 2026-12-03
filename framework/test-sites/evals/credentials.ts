import { API_KEY_ENV, EVAL_API_KEY_SECRET, EVAL_KEY_COMMAND, PLAN_LOGIN_OPTION } from './settings'

export interface SecretId {
  service: string
  name: string
}

export interface SecretStore {
  get(id: SecretId): Promise<string | null>
  set(entry: SecretId & { value: string }): Promise<void>
  delete(id: SecretId): Promise<boolean>
}

export const osSecretStore: SecretStore = Bun.secrets

export type BillingMode = 'env' | 'store' | 'plan'

export interface Billing {
  mode: BillingMode
  hostEnv: Record<string, string>
  unsetEnv: string[]
}

export const BILLING_LINES: Record<BillingMode, string> = {
  env: 'billing: api key (env)',
  store: 'billing: api key (credential store)',
  plan: 'billing: plan login',
}

export const MISSING_KEY_MESSAGE = `No eval API key: run "${EVAL_KEY_COMMAND}" (or pass --${PLAN_LOGIN_OPTION}).`

export class MissingKeyError extends Error {
  constructor() {
    super(MISSING_KEY_MESSAGE)
    this.name = 'MissingKeyError'
  }
}

const present = (value: string | null | undefined): value is string => typeof value === 'string' && value.trim() !== ''

export async function resolveBilling(options: {
  planLogin: boolean
  env: Record<string, string | undefined>
  store: SecretStore
}): Promise<Billing> {
  if (options.planLogin) return { mode: 'plan', hostEnv: {}, unsetEnv: [API_KEY_ENV] }
  const fromEnv = options.env[API_KEY_ENV]
  if (present(fromEnv)) return { mode: 'env', hostEnv: { [API_KEY_ENV]: fromEnv }, unsetEnv: [] }
  const fromStore = await options.store.get(EVAL_API_KEY_SECRET)
  if (present(fromStore)) return { mode: 'store', hostEnv: { [API_KEY_ENV]: fromStore }, unsetEnv: [] }
  throw new MissingKeyError()
}
