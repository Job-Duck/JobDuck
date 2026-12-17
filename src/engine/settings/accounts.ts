import { z } from 'zod'

export const ACCOUNT_CHANNELS = ['mail', 'linkedin', 'x'] as const
export type AccountChannel = (typeof ACCOUNT_CHANNELS)[number]

export const ACCOUNT_PAGES = ['applications', 'network'] as const
export type AccountPage = (typeof ACCOUNT_PAGES)[number]

interface AccountSetting {
  table: 'track' | 'network'
  key: string
}

/** Each page's channels and the settings.toml setting holding the account that page acts from. */
export const PAGE_ACCOUNTS = {
  applications: { mail: { table: 'track', key: 'mail_account' } },
  network: {
    mail: { table: 'network', key: 'mail_account' },
    linkedin: { table: 'network', key: 'linkedin_account' },
    x: { table: 'network', key: 'x_account' },
  },
} as const satisfies Record<AccountPage, Partial<Record<AccountChannel, AccountSetting>>>

const SETTINGS_TAB: Record<AccountPage, string> = { applications: 'Applications', network: 'Networking' }

export type AccountSettings = Record<AccountSetting['table'], Record<string, unknown>>

export type AccountStatus = 'match' | 'mismatch' | 'not_set'

export interface AccountCheck {
  status: AccountStatus
  expected: string | null
  setting: string
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const X_HANDLE = /^[a-z0-9_]{1,15}$/
const X_HOSTS = new Set(['x.com', 'twitter.com', 'mobile.twitter.com', 'mobile.x.com'])

function parseUrl(value: string): URL | null {
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`)
  } catch {
    return null
  }
}

function linkedinSlug(value: string): string | null {
  const url = parseUrl(value)
  if (!url) return null
  const host = url.hostname.toLowerCase()
  if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return null
  const slug = /^\/in\/([^/]+)\/?$/.exec(url.pathname)?.[1]
  if (!slug) return null
  try {
    return `/in/${decodeURIComponent(slug).toLowerCase()}`
  } catch {
    return null
  }
}

function xHandle(value: string): string | null {
  const bare = value.replace(/^@/, '').toLowerCase()
  if (X_HANDLE.test(bare)) return `@${bare}`
  const url = parseUrl(value)
  if (!url || !X_HOSTS.has(url.hostname.toLowerCase().replace(/^www\./, ''))) return null
  const handle = /^\/@?([^/]+)\/?$/.exec(url.pathname)?.[1]?.toLowerCase()
  return handle && X_HANDLE.test(handle) ? `@${handle}` : null
}

/** The form two accounts are compared in, or null when the value is not an account of that channel. */
export function normalizeAccount(channel: AccountChannel, value: string | null | undefined): string | null {
  const text = (value ?? '').trim()
  if (text === '') return null
  if (channel === 'mail') {
    const address = text.toLowerCase()
    return EMAIL.test(address) ? address : null
  }
  return channel === 'linkedin' ? linkedinSlug(text) : xHandle(text)
}

const DESCRIBED: Record<AccountChannel, string> = {
  mail: 'an email address',
  linkedin: 'a LinkedIn profile URL such as https://www.linkedin.com/in/your-name',
  x: 'an X handle such as @your_handle or its x.com URL',
}

/** A settings.toml account: blank (not set) or a value that normalizes for its channel. */
export const accountSetting = (channel: AccountChannel) => z.string().trim()
  .refine((value) => value === '' || normalizeAccount(channel, value) !== null, `must be blank or ${DESCRIBED[channel]}`)
  .default('')

/** Gmail delivers every dotted spelling of a local part to one mailbox; other domains may not. */
const DOT_INSENSITIVE_MAIL_DOMAIN = 'gmail.com'

function withoutIgnoredDots(address: string): string {
  const [local, domain] = address.split('@')
  return domain === DOT_INSENSITIVE_MAIL_DOMAIN ? `${local!.replaceAll('.', '')}@${domain}` : address
}

/** Whether two normalized accounts of a channel name the same account. */
function isSameAccount(channel: AccountChannel, a: string, b: string): boolean {
  return a === b || (channel === 'mail' && withoutIgnoredDots(a) === withoutIgnoredDots(b))
}

const settingName = ({ table, key }: AccountSetting) => `[${table}] ${key}`

function settingFor(page: AccountPage, channel: AccountChannel): AccountSetting {
  const setting = (PAGE_ACCOUNTS[page] as Partial<Record<AccountChannel, AccountSetting>>)[channel]
  if (!setting) {
    throw new Error(`the ${page} page has no ${channel} account; its channels are ${Object.keys(PAGE_ACCOUNTS[page]).join(', ')}`)
  }
  return setting
}

export function checkAccount(
  settings: AccountSettings, page: AccountPage, channel: AccountChannel, observed: string | null | undefined,
): AccountCheck {
  const setting = settingFor(page, channel)
  const stored = settings[setting.table]?.[setting.key]
  const expected = normalizeAccount(channel, typeof stored === 'string' ? stored : '')
  if (expected === null) return { status: 'not_set', expected: null, setting: settingName(setting) }
  const seen = normalizeAccount(channel, observed)
  const status = seen !== null && isSameAccount(channel, seen, expected) ? 'match' : 'mismatch'
  return { status, expected, setting: settingName(setting) }
}

/** The normalized account when observed matches the page's setting; otherwise an error saying what is wrong. */
export function requireAccount(
  settings: AccountSettings, page: AccountPage, channel: AccountChannel, observed: string | null | undefined,
): string {
  const check = checkAccount(settings, page, channel, observed)
  if (check.status === 'match') return check.expected!
  if (check.status === 'not_set') {
    throw new Error(`no ${channel} account is set for the ${page} page (${check.setting}): the user sets it in the `
      + `dashboard Settings, ${SETTINGS_TAB[page]} tab; nothing was recorded`)
  }
  const seen = (observed ?? '').trim()
  throw new Error(`the ${channel} account does not match ${check.setting}: expected ${check.expected}, observed `
    + `${seen === '' ? 'no account' : JSON.stringify(seen)}; nothing was recorded`)
}

export interface ChannelAccountState {
  setting: string
  set: boolean
}

export type AccountsStatus = { [P in AccountPage]: Record<keyof (typeof PAGE_ACCOUNTS)[P], ChannelAccountState> }

export function accountsStatus(settings: AccountSettings): AccountsStatus {
  const pageStatus = (page: AccountPage) => Object.fromEntries(Object.keys(PAGE_ACCOUNTS[page]).map((channel) => {
    const check = checkAccount(settings, page, channel as AccountChannel, null)
    return [channel, { setting: check.setting, set: check.status !== 'not_set' }]
  }))
  return Object.fromEntries(ACCOUNT_PAGES.map((page) => [page, pageStatus(page)])) as AccountsStatus
}
