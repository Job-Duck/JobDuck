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

export const contactDegreeLabel = (degree: number | null) => {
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
