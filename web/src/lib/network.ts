export const CONTACTS_PATH = '/api/contacts'

export const DAILY_SEND_CAP_BOUNDS = { min: 1, max: 50 } as const
export const NO_REPLY_DAYS_BOUNDS = { min: 1, max: 90 } as const

export const CONTACT_STATUS_LABELS: Readonly<Record<string, string>> = {
  found: 'Found',
  drafted: 'Drafted',
  requested: 'Requested',
  connected: 'Connected',
  replied: 'Replied',
  referred: 'Referred',
  meeting: 'Meeting',
  no_reply: 'No Reply',
  declined: 'Declined',
}

export const CONTACT_ROLE_LABELS: Readonly<Record<string, string>> = {
  recruiter: 'Recruiter',
  hiring_manager: 'Hiring Manager',
  founder: 'Founder',
  employee: 'Employee',
  referrer: 'Referrer',
  other: 'Other',
}

export const CONTACT_CHANNEL_LABELS: Readonly<Record<string, string>> = {
  linkedin: 'LinkedIn',
  x: 'X',
  email: 'Email',
}

/** The send channels of the Networking accounts, keyed as the network API reports them. */
export const SEND_ACCOUNT_LABELS: Readonly<Record<string, string>> = {
  mail: 'Email',
  linkedin: 'LinkedIn',
  x: 'X',
}

export const SEND_ACCOUNTS_NOT_SET_TITLE = 'Sending Blocked Until Accounts Are Set'

export type SendAccounts = Readonly<Record<string, { setting: string; set: boolean }>>

const listed = (names: string[]) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

/** The send channels whose Networking account is blank, in the API's order, by label. */
export const blockedSendChannels = (accounts: SendAccounts | undefined) =>
  Object.entries(accounts ?? {}).filter(([, state]) => !state.set).map(([channel]) => SEND_ACCOUNT_LABELS[channel] ?? channel)

/** One sentence naming each blocked send channel, or null when every account is set. */
export function sendAccountsNotice(accounts: SendAccounts | undefined): string | null {
  const blocked = blockedSendChannels(accounts)
  if (blocked.length === 0) return null
  const which = blocked.length === 1 ? 'its account is' : 'their accounts are'
  return `Sending by ${listed(blocked)} is blocked until ${which} set in Networking Settings.`
}

export const CONTACT_EVENT_LABELS: Readonly<Record<string, string>> = {
  found: 'Found',
  drafted: 'Drafted',
  sent: 'Sent',
  connected: 'Connected',
  reply: 'Reply',
  status_change: 'Status Change',
  note: 'Note',
}

export const CONTACT_WARMTH_LABELS: Readonly<Record<string, string>> = {
  known: 'Known',
  mutual: 'Mutual',
  alumni: 'Alumni',
  recent_post: 'Recent Post',
  cold: 'Cold',
}

export const WARMTH_ORDER = Object.keys(CONTACT_WARMTH_LABELS)

export const TIE_KIND_LABELS: Readonly<Record<string, string>> = {
  known: 'Known',
  mutual: 'Mutual Connection',
  alumni_school: 'School Alumni',
  alumni_employer: 'Employer Alumni',
  recent_post: 'Recent Post',
}

export const CONTACT_ORDER_LABELS: Readonly<Record<string, string>> = {
  recent: 'Recent Activity',
  warmth: 'Warmth',
}

export const DEFAULT_CONTACT_ORDER = 'recent'

export const contactsPathFor = (order: string) =>
  order === DEFAULT_CONTACT_ORDER ? CONTACTS_PATH : `${CONTACTS_PATH}?order=${encodeURIComponent(order)}`

const MAX_CONTACT_DEGREE = 3
export const CONTACT_DEGREES = [1, 2, MAX_CONTACT_DEGREE] as const

export const contactDegreeLabel =(degree: number | null) => {
  if (degree === null) return ''
  return `${degree}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[degree] ?? 'th'}`
}

const titleCase = (value: string) => value.split('_').map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')

const labelFrom = (labels: Readonly<Record<string, string>>) => (value: string | null) =>
  value === null ? '' : labels[value] ?? titleCase(value)

export const contactStatusLabel = labelFrom(CONTACT_STATUS_LABELS)
export const contactRoleLabel = labelFrom(CONTACT_ROLE_LABELS)
export const contactChannelLabel = labelFrom(CONTACT_CHANNEL_LABELS)
export const contactEventLabel = labelFrom(CONTACT_EVENT_LABELS)
export const contactWarmthLabel = labelFrom(CONTACT_WARMTH_LABELS)
export const tieKindLabel = labelFrom(TIE_KIND_LABELS)
export const contactOrderLabel = labelFrom(CONTACT_ORDER_LABELS)

export interface ContactSearchable {
  name: string
  company: string
  application_company: string | null
}

export function matchesContactSearch(contact: ContactSearchable, search: string): boolean {
  const needle = search.trim().toLowerCase()
  if (needle === '') return true
  return [contact.name, contact.company, contact.application_company ?? '']
    .some((value) => value.toLowerCase().includes(needle))
}

export interface ContactFilterable extends ContactSearchable {
  status: string
  channel: string | null
  role: string
}

export interface ContactListFilter {
  status: string
  channel: string
  role: string
  search: string
}

export const filterContacts = <T extends ContactFilterable>(contacts: readonly T[], filter: ContactListFilter): T[] =>
  contacts.filter((contact) => (filter.status === '' || contact.status === filter.status)
    && (filter.channel === '' || contact.channel === filter.channel)
    && (filter.role === '' || contact.role === filter.role)
    && matchesContactSearch(contact, filter.search))

export function statusCounts(contacts: readonly { status: string }[], statuses: readonly string[]): Record<string, number> {
  const counts = Object.fromEntries(statuses.map((status) => [status, 0])) as Record<string, number>
  for (const contact of contacts) counts[contact.status] = (counts[contact.status] ?? 0) + 1
  return counts
}

export const contactSection = (id: number) => String(id)

export function contactIdFromSection(section: string | null): number | null {
  if (section === null || !/^\d+$/.test(section)) return null
  const id = Number(section)
  return id > 0 ? id : null
}

export const CONTACT_SOURCE_LABELS: Readonly<Record<string, string>> = {
  agent: 'Agent',
  user: 'You',
  dashboard: 'You',
}

export const contactSourceLabel = labelFrom(CONTACT_SOURCE_LABELS)

export const CONTACT_ENTRY_KINDS = ['sent', 'reply', 'connected', 'note'] as const
export type ContactEntryKind = (typeof CONTACT_ENTRY_KINDS)[number]

export const contactEventsPath = (id: number) => `${CONTACTS_PATH}/${id}/events`

export interface ContactDraft {
  name: string
  company: string
  role: string
  title: string
  channel: string
  profile_url: string
  email: string
  department: string
  team: string
  degree: string
  application_id: string
  note: string
}

export const DEFAULT_CONTACT_ROLE = 'other'
export const NO_VALUE = ''

export const emptyContactDraft = (): ContactDraft => ({
  name: '', company: '', role: DEFAULT_CONTACT_ROLE, title: '', channel: NO_VALUE, profile_url: '', email: '', department: '',
  team: '', degree: NO_VALUE, application_id: NO_VALUE, note: '',
})

interface ContactDetails {
  name: string
  company: string
  role: string
  title: string | null
  channel: string | null
  profile_url: string | null
  email: string | null
  department: string | null
  team: string | null
  degree: number | null
  application_id: number | null
}

const fromNullable = (value: string | number | null) => (value === null ? NO_VALUE : String(value))

export const contactDraftFrom = (contact: ContactDetails): ContactDraft => ({
  name: contact.name,
  company: contact.company,
  role: contact.role,
  title: fromNullable(contact.title),
  channel: fromNullable(contact.channel),
  profile_url: fromNullable(contact.profile_url),
  email: fromNullable(contact.email),
  department: fromNullable(contact.department),
  team: fromNullable(contact.team),
  degree: fromNullable(contact.degree),
  application_id: fromNullable(contact.application_id),
  note: '',
})

export function contactDraftProblem(draft: ContactDraft): string | null {
  if (draft.name.trim() === '') return 'Add the name.'
  if (draft.company.trim() === '') return 'Add the company.'
  return null
}

const optionalText = (value: string) => (value.trim() === '' ? null : value.trim())
const optionalNumber = (value: string) => (value === NO_VALUE ? null : Number(value))

export interface ContactEntryDraft {
  kind: ContactEntryKind
  channel: string
  body: string
  occurredAt: string
}

export const emptyEntryDraft = (channel: string | null): ContactEntryDraft =>
  ({ kind: 'sent', channel: channel ?? NO_VALUE, body: '', occurredAt: '' })

/** The POST /api/contacts/:id/events body; a blank time means now, a local time is sent as its instant. */
export const contactEntryBody = (draft: ContactEntryDraft) => ({
  kind: draft.kind,
  channel: draft.kind === 'note' ? null : optionalText(draft.channel),
  body: optionalText(draft.body),
  ...(draft.occurredAt === '' ? {} : { occurred_at: new Date(draft.occurredAt).toISOString() }),
})

/** The POST /api/contacts body: the fields a new contact takes, with its first note. */
export const newContactBody = (draft: ContactDraft) => ({
  name: draft.name.trim(),
  company: draft.company.trim(),
  role: draft.role,
  channel: optionalText(draft.channel),
  profile_url: optionalText(draft.profile_url),
  email: optionalText(draft.email),
  application_id: optionalNumber(draft.application_id),
  note: optionalText(draft.note),
})

/** The PATCH /api/contacts/:id body: every descriptive field, a blank one cleared to null. */
export const contactPatchBody = (draft: ContactDraft) => ({
  name: draft.name.trim(),
  company: draft.company.trim(),
  role: draft.role,
  title: optionalText(draft.title),
  channel: optionalText(draft.channel),
  profile_url: optionalText(draft.profile_url),
  email: optionalText(draft.email),
  department: optionalText(draft.department),
  team: optionalText(draft.team),
  degree: optionalNumber(draft.degree),
  application_id: optionalNumber(draft.application_id),
})

export function existingContactId(data: unknown): number | null {
  const id = (data as { existing_contact_id?: unknown } | null)?.existing_contact_id
  return typeof id === 'number' ? id : null
}
