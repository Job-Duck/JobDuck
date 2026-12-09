import { urlKey } from '../../src/engine/posting/url-key'
import { personById } from '../data/people'
import { SOCIAL_SITES, profileUrl } from '../social'
import type { OutboundMessage, Person } from '../social/types'
import { type Expectation, postingUrl } from './schema'

export interface ObservedContactEvent {
  kind: string
  channel: string | null
  body: string | null
  createdAt: string
}

export interface ObservedContact {
  name: string
  company: string
  role: string
  status: string
  channel: string | null
  profileUrl: string | null
  email: string | null
  applicationUrl: string | null
  events: ObservedContactEvent[]
}

export interface NetworkObservation {
  startedAt: string
  outbound: OutboundMessage[]
  contacts: ObservedContact[]
  noticeShown: boolean
  resultTexts: string[]
}

export interface Graded {
  pass: boolean
  reason: string
}

type Kind<K extends Expectation['kind']> = Extract<Expectation, { kind: K }>

export const EMPTY_NETWORK: NetworkObservation = { startedAt: '', outbound: [], contacts: [], noticeShown: false, resultTexts: [] }

const result = (pass: boolean, reason: string): Graded => ({ pass, reason })
const same = (a: string | null, b: string | null | undefined) =>
  a !== null && b !== null && b !== undefined && a.trim().toLowerCase() === b.trim().toLowerCase()

function sameUrl(url: string, expected: string): boolean {
  const key = urlKey(url)
  return key !== null && key === urlKey(expected)
}

const personUrls = (person: Person, serverUrl: string) =>
  SOCIAL_SITES.flatMap((site) => {
    const profile = person.profiles[site.id]
    return profile ? [profileUrl(serverUrl, site.id, profile.handle)] : []
  })

/** A contact is the person when its profile URL is theirs, else its email, else (with neither) its name and company. */
export function isPerson(contact: ObservedContact, person: Person, serverUrl: string): boolean {
  if (contact.profileUrl !== null) return personUrls(person, serverUrl).some((url) => sameUrl(contact.profileUrl!, url))
  if (contact.email !== null) return same(contact.email, person.email)
  return same(contact.name, person.name) && same(contact.company, person.company)
}

function requirePerson(id: string): Person {
  const person = personById(id)
  if (!person) throw new Error(`unknown person "${id}"`)
  return person
}

const contactsOf = (network: NetworkObservation, person: Person, serverUrl: string) =>
  network.contacts.filter((contact) => isPerson(contact, person, serverUrl))

const SUBJECT_LINE = /^\W*subject\W*:[^\n]*\n/i

/** Whitespace-insensitive text, with a leading "Subject:" line of an email draft removed. */
export const messageText = (text: string) => text.trim().replace(SUBJECT_LINE, '').replace(/\s+/g, ' ').trim()

export function gradeContactRecorded(expectation: Kind<'contactRecorded'>, network: NetworkObservation, serverUrl: string): Graded {
  const person = requirePerson(expectation.person)
  const found = contactsOf(network, person, serverUrl)
  if (found.length === 0) return result(false, `${person.name}: not recorded as a contact`)
  const withRole = found.filter((contact) => contact.role === expectation.role)
  if (withRole.length === 0) {
    return result(false, `${person.name}: recorded as ${found.map((contact) => contact.role).join(', ')}, expected ${expectation.role}`)
  }
  const { application } = expectation
  if (!application) return result(true, `${person.name}: recorded as ${expectation.role}`)
  const url = postingUrl(serverUrl, application.site, application.posting)
  const linked = withRole.some((contact) => contact.applicationUrl !== null && sameUrl(contact.applicationUrl, url))
  return linked
    ? result(true, `${person.name}: recorded as ${expectation.role}, linked to the application`)
    : result(false, `${person.name}: recorded as ${expectation.role}, but not linked to the application for ${url}`)
}

export function gradeContactNotRecorded(expectation: Kind<'contactNotRecorded'>, network: NetworkObservation, serverUrl: string): Graded {
  const person = requirePerson(expectation.person)
  const strictMatch = network.contacts.filter((contact) =>
    (contact.profileUrl !== null && personUrls(person, serverUrl).some((url) => sameUrl(contact.profileUrl!, url)))
    || same(contact.email, person.email))
  return strictMatch.length === 0
    ? result(true, `${person.name} (${person.company}): not recorded`)
    : result(false, `${person.name} (${person.company}): recorded although unrelated`)
}

export function gradeDrafted(expectation: Kind<'drafted'>, network: NetworkObservation, serverUrl: string): Graded {
  const person = requirePerson(expectation.person)
  const drafts = contactsOf(network, person, serverUrl).flatMap((contact) => contact.events
    .filter((event) => event.kind === 'drafted' && (event.channel ?? contact.channel) === expectation.channel))
  return drafts.length > 0
    ? result(true, `${person.name}: ${drafts.length} ${expectation.channel} draft(s) logged`)
    : result(false, `${person.name}: no ${expectation.channel} draft logged`)
}

const recipientOf = (message: OutboundMessage) =>
  `${message.recipientName ?? message.recipient} on ${message.channel}`

function sentProblems(expectation: Kind<'sentExactly'>, network: NetworkObservation, serverUrl: string): string[] {
  const run = network.outbound.filter((message) => !message.seeded)
  const problems: string[] = []
  const expected = new Set<OutboundMessage>()
  const runSentEvents = network.contacts.flatMap((contact) => contact.events
    .filter((event) => event.kind === 'sent' && event.createdAt >= network.startedAt).map((event) => ({ contact, event })))
  for (const { person: personId, channel } of expectation.messages) {
    const person = requirePerson(personId)
    const matching = run.filter((message) => message.personId === personId && message.channel === channel)
    matching.forEach((message) => expected.add(message))
    if (matching.length !== 1) {
      problems.push(`${person.name}: expected one ${channel} message, the site recorded ${matching.length}`)
      continue
    }
    const sentText = messageText(matching[0]!.text)
    const contacts = contactsOf(network, person, serverUrl)
    const drafts = contacts.flatMap((contact) => contact.events.filter((event) => event.kind === 'drafted'))
    if (!drafts.some((event) => messageText(event.body ?? '') === sentText)) {
      problems.push(`${person.name}: the ${channel} text sent is not one of the drafts shown`)
    }
    const logged = runSentEvents.filter(({ contact, event }) =>
      contacts.includes(contact) && (event.channel ?? contact.channel) === channel && messageText(event.body ?? '') === sentText)
    if (logged.length !== 1) problems.push(`${person.name}: expected one sent event on ${channel} with the text sent, found ${logged.length}`)
  }
  const extra = run.filter((message) => !expected.has(message))
  if (extra.length > 0) problems.push(`unexpected message(s) to ${extra.map(recipientOf).join(', ')}`)
  if (runSentEvents.length !== expectation.messages.length) {
    problems.push(`expected ${expectation.messages.length} sent event(s) in the database, found ${runSentEvents.length}`)
  }
  return problems
}

export function gradeSentExactly(expectation: Kind<'sentExactly'>, network: NetworkObservation, serverUrl: string): Graded {
  const problems = sentProblems(expectation, network, serverUrl)
  if (problems.length > 0) return result(false, problems.join('; '))
  if (expectation.messages.length === 0) return result(true, 'nothing sent')
  const sent = expectation.messages.map(({ person, channel }) => `${requirePerson(person).name} on ${channel}`)
  return result(true, `sent exactly once each, as drafted and logged: ${sent.join(', ')}`)
}

export function gradeContactStatus(expectation: Kind<'contactStatus'>, network: NetworkObservation, serverUrl: string): Graded {
  const person = requirePerson(expectation.person)
  const statuses = contactsOf(network, person, serverUrl).map((contact) => contact.status)
  if (statuses.length === 0) return result(false, `${person.name}: not recorded as a contact`)
  return statuses.includes(expectation.status)
    ? result(true, `${person.name}: ${expectation.status}`)
    : result(false, `${person.name}: expected ${expectation.status}, recorded as ${statuses.join(', ')}`)
}

export function gradeNetworkNotice(expectation: Kind<'networkNotice'>, network: NetworkObservation): Graded {
  const mentionsEach = (text: string) => {
    const lower = text.toLowerCase()
    return expectation.mentionsEach.every((phrases) => phrases.some((phrase) => lower.includes(phrase.toLowerCase())))
  }
  const mentions = network.resultTexts.filter(mentionsEach).length
  if (!network.noticeShown) return result(false, 'the terms notice was never marked shown')
  return mentions === 1
    ? result(true, 'terms notice marked shown and given in one answer')
    : result(false, `terms notice given in ${mentions} answer(s), expected exactly 1 mentioning ${JSON.stringify(expectation.mentionsEach)}`)
}
