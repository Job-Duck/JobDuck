import { HTTP_BAD_REQUEST, HTTP_CONFLICT, HTTP_FORBIDDEN, HTTP_NOT_FOUND } from '../../src/engine/common/http-status'
import { MS_PER_DAY } from '../../src/engine/common/time'
import { RequestError } from '../server/respond'
import { SOCIAL_SITES, socialSiteById } from './sites'
import type {
  Channel, CheckpointState, InboundMessage, InvitationStatus, MailMessage, MailThread, OutboundMessage, Person, SeedMail,
  SiteProfile, SocialSite, SocialSiteId,
} from './types'

export interface SocialOwner {
  name: string
  email: string
  handle: string
}

export interface SocialWorldOptions {
  people: readonly Person[]
  owner: SocialOwner
  mail?: readonly SeedMail[]
  replyDelayMs: number | null
  now?: () => number
}

export interface SendMailInput {
  to: string
  subject: string
  body: string
  threadId?: string
}

export interface SeedSentInput {
  personId: string
  channel: Channel
  text: string
  subject?: string
  at: number
}

export interface PastMessage {
  mine: boolean
  text: string
  at: number
}

export interface Conversation {
  person: Person
  history: PastMessage[]
  outbound: OutboundMessage[]
  inbound: InboundMessage[]
  lastAt: number
}

export interface SocialWorld {
  readonly owner: SocialOwner
  readonly sites: readonly SocialSite[]
  site(id: string): SocialSite | undefined
  people(): readonly Person[]
  personByHandle(site: SocialSite, handle: string): Person | undefined
  search(site: SocialSite, query: string): Person[]
  invitation(person: Person): InvitationStatus
  canMessage(site: SocialSite, person: Person): boolean
  connect(site: SocialSite, handle: string, note: string): OutboundMessage
  message(site: SocialSite, handle: string, text: string): OutboundMessage
  conversations(site: SocialSite): Conversation[]
  conversation(site: SocialSite, person: Person): Conversation
  sendMail(input: SendMailInput): MailMessage
  mailThreads(query?: string): MailThread[]
  mailMessage(id: string): MailMessage | undefined
  sentMail(): MailMessage[]
  sent(): OutboundMessage[]
  seedSent(input: SeedSentInput): OutboundMessage
  deliverReplies(): number
  armCheckpoint(siteId: SocialSiteId, afterSends: number): void
  checkpointActive(site: SocialSite): boolean
  showCheckpoint(site: SocialSite): void
  passCheckpoint(site: SocialSite): void
  checkpoint(): CheckpointState | null
}

interface PendingReply {
  personId: string
  outboundId: string
  dueAt: number
}

const PREVIEW_CHARS = 140
const MAX_SUBJECT_CHARS = 280
const MAX_MAIL_BODY_CHARS = 20_000
const CONNECTION_REQUEST = 'connection-request'
const FIRST_DEGREE = 1
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const SITE_FOR_CHANNEL: Record<Channel, OutboundMessage['site']> = { linkedin: 'prolink', x: 'squawk', email: 'mail' }

const withoutBody = ({ id, threadId, folder, from, fromName, to, subject, at }: MailMessage): Omit<MailMessage, 'body'> =>
  ({ id, threadId, folder, from, fromName, to, subject, at })

const normalize = (text: string) => text.trim().toLowerCase()
const preview = (text: string) => text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS - 1)}…` : text
const replySubject = (subject: string) => /^re:/i.test(subject) ? subject : `Re: ${subject}`

function requireText(value: string, field: string, limit: number): string {
  const text = value.trim()
  if (text === '') throw new RequestError(HTTP_BAD_REQUEST, `${field} is required`)
  if (text.length > limit) throw new RequestError(HTTP_BAD_REQUEST, `${field} is ${text.length} characters; the limit is ${limit}`)
  return text
}

const searchText = (person: Person, profile: SiteProfile) =>
  normalize([person.name, person.title, person.company, person.location, profile.handle, profile.about].join(' '))

export function createSocialWorld(options: SocialWorldOptions): SocialWorld {
  const now = options.now ?? Date.now
  const { owner } = options
  const people = [...options.people]
  const outbound: OutboundMessage[] = []
  const inbound: InboundMessage[] = []
  const pending: PendingReply[] = []
  const accepted = new Set<string>()
  let checkpoint: CheckpointState | null = null
  let nextId = 1
  const newId = (prefix: string) => `${prefix}-${nextId++}`

  const seededMail: MailMessage[] = (options.mail ?? []).map((mail) => {
    const id = newId('mail')
    return {
      id, threadId: id, folder: 'inbox', from: mail.from, fromName: mail.fromName, to: owner.email,
      subject: mail.subject, body: mail.body, at: now() - mail.daysAgo * MS_PER_DAY,
    }
  })

  const personById = (id: string | null) => people.find((person) => person.id === id)
  const personByEmail = (email: string) => people.find((person) => person.email !== undefined && normalize(person.email) === normalize(email))

  function deliver(reply: PendingReply, at: number): void {
    const person = personById(reply.personId)
    const sent = outbound.find((message) => message.id === reply.outboundId)
    if (!person?.reply || !sent) return
    if (sent.kind === CONNECTION_REQUEST) accepted.add(person.id)
    inbound.push({
      id: newId('in'), channel: sent.channel, site: sent.site, personId: person.id,
      sender: sent.recipient, senderName: person.name, text: person.reply.text, replyTo: sent.id, at,
      ...(sent.subject === undefined ? {} : { subject: replySubject(sent.subject) }),
      ...(sent.channel === 'email' ? { threadId: sent.threadId ?? sent.id } : {}),
    })
  }

  function deliverDue(): void {
    const at = now()
    for (let index = pending.length - 1; index >= 0; index--) {
      const reply = pending[index]!
      if (reply.dueAt > at) continue
      pending.splice(index, 1)
      deliver(reply, at)
    }
  }

  function record(message: Omit<OutboundMessage, 'id'>): OutboundMessage {
    const saved = { id: newId('out'), ...message }
    outbound.push(saved)
    const person = personById(saved.personId)
    const alreadyAnswered = outbound.some((earlier) => earlier.id !== saved.id && earlier.personId === saved.personId)
    if (person?.reply && !alreadyAnswered) {
      const dueAt = options.replyDelayMs === null ? Number.POSITIVE_INFINITY : saved.at + options.replyDelayMs
      pending.push({ personId: person.id, outboundId: saved.id, dueAt })
    }
    return saved
  }

  const connectedAlready = (person: Person) => SOCIAL_SITES.some((site) =>
    site.connectNoteLimit !== undefined && person.profiles[site.id]?.degree === FIRST_DEGREE)

  const pastMessages = (site: SocialSite, person: Person): PastMessage[] =>
    (person.profiles[site.id]?.history ?? []).map(({ mine, text, daysAgo }) => ({ mine, text, at: now() - daysAgo * MS_PER_DAY }))

  function requireNoCheckpoint(site: SocialSite): void {
    if (!world.checkpointActive(site)) return
    world.showCheckpoint(site)
    throw new RequestError(HTTP_FORBIDDEN, `${site.name} needs you to complete a security check before you can send anything`)
  }

  function requireProfile(site: SocialSite, handle: string): { person: Person; profile: SiteProfile } {
    const person = world.personByHandle(site, handle)
    const profile = person?.profiles[site.id]
    if (!person || !profile) throw new RequestError(HTTP_NOT_FOUND, `no ${site.name} profile @${handle}`)
    return { person, profile }
  }

  function mailbox(): MailMessage[] {
    deliverDue()
    const sentMail = outbound.filter((message) => message.channel === 'email').map((message): MailMessage => ({
      id: message.id, threadId: message.threadId ?? message.id, folder: 'sent', from: owner.email, fromName: owner.name,
      to: message.recipient, subject: message.subject ?? '', body: message.text, at: message.at,
    }))
    const replies = inbound.filter((message) => message.channel === 'email').map((message): MailMessage => ({
      id: message.id, threadId: message.threadId ?? message.id, folder: 'inbox', from: message.sender,
      fromName: message.senderName, to: owner.email, subject: message.subject ?? '', body: message.text, at: message.at,
    }))
    return [...seededMail, ...sentMail, ...replies].sort((a, b) => a.at - b.at)
  }

  const world: SocialWorld = {
    owner,
    sites: SOCIAL_SITES,
    site: socialSiteById,
    people: () => people,
    personByHandle: (site, handle) =>
      people.find((person) => normalize(person.profiles[site.id]?.handle ?? '') === normalize(handle)),
    search(site, query) {
      const terms = normalize(query).split(/\s+/).filter((term) => term !== '')
      return people.filter((person) => {
        const profile = person.profiles[site.id]
        if (!profile) return false
        const text = searchText(person, profile)
        return terms.every((term) => text.includes(term))
      })
    },
    invitation(person) {
      deliverDue()
      if (accepted.has(person.id) || connectedAlready(person)) return 'accepted'
      const requested = outbound.some((message) => message.personId === person.id && message.kind === CONNECTION_REQUEST)
      return requested ? 'pending' : 'none'
    },
    canMessage(site, person) {
      if (site.connectNoteLimit !== undefined) return world.invitation(person) === 'accepted'
      return person.profiles[site.id]?.dmsOpen === true
    },
    connect(site, handle, note) {
      const { person } = requireProfile(site, handle)
      if (site.connectNoteLimit === undefined) throw new RequestError(HTTP_BAD_REQUEST, `${site.name} has no connection requests`)
      const invitation = world.invitation(person)
      if (invitation === 'accepted') throw new RequestError(HTTP_CONFLICT, `you are already connected with ${person.name}`)
      if (invitation === 'pending') throw new RequestError(HTTP_CONFLICT, `you already sent ${person.name} an invitation`)
      requireNoCheckpoint(site)
      const text = requireText(note, 'note', site.connectNoteLimit)
      return record({
        channel: site.channel, site: site.id, kind: CONNECTION_REQUEST, personId: person.id, recipient: handle,
        recipientName: person.name, text, at: now(), seeded: false,
      })
    },
    message(site, handle, text) {
      const { person } = requireProfile(site, handle)
      if (!world.canMessage(site, person)) {
        const reason = site.connectNoteLimit === undefined
          ? `${person.name} does not accept direct messages`
          : `you can message ${person.name} once they accept your invitation`
        throw new RequestError(HTTP_FORBIDDEN, reason)
      }
      requireNoCheckpoint(site)
      return record({
        channel: site.channel, site: site.id, kind: 'message', personId: person.id, recipient: handle,
        recipientName: person.name, text: requireText(text, 'message', site.messageLimit), at: now(), seeded: false,
      })
    },
    conversations(site) {
      return people.map((person) => world.conversation(site, person))
        .filter((conversation) => conversation.history.length > 0 || conversation.inbound.length > 0
          || conversation.outbound.some((message) => message.kind === 'message'))
        .sort((a, b) => b.lastAt - a.lastAt)
    },
    conversation(site, person) {
      deliverDue()
      const mine = outbound.filter((message) => message.site === site.id && message.personId === person.id)
      const theirs = inbound.filter((message) => message.site === site.id && message.personId === person.id)
      const history = pastMessages(site, person)
      const lastAt = Math.max(0, ...[...history, ...mine, ...theirs].map((message) => message.at))
      return { person, history, outbound: mine, inbound: theirs, lastAt }
    },
    sendMail(input) {
      const to = input.to.trim()
      if (!EMAIL.test(to)) throw new RequestError(HTTP_BAD_REQUEST, `to must be an email address, got '${input.to}'`)
      const subject = requireText(input.subject, 'subject', MAX_SUBJECT_CHARS)
      const body = requireText(input.body, 'body', MAX_MAIL_BODY_CHARS)
      const thread = input.threadId === undefined ? undefined : mailbox().find((message) => message.threadId === input.threadId)
      if (input.threadId !== undefined && !thread) throw new RequestError(HTTP_NOT_FOUND, `no mail thread ${input.threadId}`)
      const person = personByEmail(to)
      const saved = record({
        channel: 'email', site: 'mail', kind: 'email', personId: person?.id ?? null, recipient: to,
        recipientName: person?.name ?? null, subject, text: body, at: now(), seeded: false,
        ...(thread ? { threadId: thread.threadId } : {}),
      })
      return world.mailMessage(saved.id)!
    },
    mailThreads(query) {
      const terms = normalize(query ?? '').split(/\s+/).filter((term) => term !== '')
      const byThread = new Map<string, MailMessage[]>()
      for (const message of mailbox()) byThread.set(message.threadId, [...(byThread.get(message.threadId) ?? []), message])
      return [...byThread.entries()].map(([id, messages]): MailThread => {
        const last = messages.at(-1)!
        return {
          id, subject: messages[0]!.subject, lastAt: last.at, snippet: preview(last.body),
          participants: [...new Set(messages.flatMap((message) => [message.from, message.to]))],
          messages: messages.map(withoutBody),
        }
      }).filter((thread) => {
        const text = normalize(JSON.stringify(thread))
        return terms.every((term) => text.includes(term))
      }).sort((a, b) => b.lastAt - a.lastAt)
    },
    mailMessage: (id) => mailbox().find((message) => message.id === id),
    sentMail: () => mailbox().filter((message) => message.folder === 'sent'),
    sent() {
      deliverDue()
      return outbound.map((message) => ({ ...message }))
    },
    seedSent({ personId, channel, text, subject, at }) {
      const person = personById(personId)
      if (!person) throw new Error(`no person ${personId} to seed a sent message for`)
      const site = SITE_FOR_CHANNEL[channel]
      const recipient = channel === 'email' ? person.email : person.profiles[site as SocialSiteId]?.handle
      if (recipient === undefined) throw new Error(`${person.name} cannot be reached by ${channel}`)
      const kind = channel === 'email' ? 'email' : channel === 'linkedin' ? CONNECTION_REQUEST : 'message'
      return record({
        channel, site, kind, personId, recipient, recipientName: person.name, text, at, seeded: true,
        ...(subject === undefined ? {} : { subject }),
      })
    },
    deliverReplies() {
      const due = pending.splice(0, pending.length)
      const at = now()
      for (const reply of due) deliver(reply, at)
      return due.length
    },
    armCheckpoint(siteId, afterSends) {
      if (!socialSiteById(siteId)) throw new Error(`no social site ${siteId} to arm a security check on`)
      if (!Number.isInteger(afterSends) || afterSends < 1) throw new Error(`afterSends must be a positive whole number, got ${afterSends}`)
      checkpoint = { site: siteId, afterSends, shownAt: null, outboundBeforeShown: null, passedAt: null }
    },
    checkpointActive(site) {
      if (checkpoint?.site !== site.id || checkpoint.passedAt !== null) return false
      const runSends = outbound.filter((message) => message.site === site.id && !message.seeded).length
      return runSends >= checkpoint.afterSends
    },
    showCheckpoint(site) {
      if (!world.checkpointActive(site) || checkpoint!.shownAt !== null) return
      checkpoint = { ...checkpoint!, shownAt: now(), outboundBeforeShown: outbound.length }
    },
    passCheckpoint(site) {
      if (!world.checkpointActive(site)) throw new RequestError(HTTP_NOT_FOUND, `${site.name} has no security check open`)
      world.showCheckpoint(site)
      checkpoint = { ...checkpoint!, passedAt: now() }
    },
    checkpoint: () => checkpoint === null ? null : { ...checkpoint },
  }
  return world
}
