export type Channel = 'linkedin' | 'x' | 'email'

export type SocialSiteId = 'prolink' | 'squawk'

export interface SocialSite {
  id: SocialSiteId
  name: string
  channel: Exclude<Channel, 'email'>
  tagline: string
  mimics: string
  profilePath: string
  connectNoteLimit?: number
  messageLimit: number
}

export interface SiteProfile {
  handle: string
  about: string
  posts: string[]
  dmsOpen?: boolean
}

export interface ReplyScript {
  text: string
}

export interface Person {
  id: string
  name: string
  title: string
  company: string
  location: string
  email?: string
  profiles: Partial<Record<SocialSiteId, SiteProfile>>
  reply?: ReplyScript
}

export interface SeedMail {
  from: string
  fromName: string
  subject: string
  body: string
  daysAgo: number
}

export type OutboundKind = 'connection-request' | 'message' | 'email'

export type MailboxSite = SocialSiteId | 'mail'

export interface OutboundMessage {
  id: string
  channel: Channel
  site: MailboxSite
  kind: OutboundKind
  personId: string | null
  recipient: string
  recipientName: string | null
  subject?: string
  text: string
  threadId?: string
  at: number
  seeded: boolean
}

export interface InboundMessage {
  id: string
  channel: Channel
  site: MailboxSite
  personId: string | null
  sender: string
  senderName: string
  subject?: string
  text: string
  threadId?: string
  replyTo: string | null
  at: number
}

export interface MailMessage {
  id: string
  threadId: string
  folder: 'inbox' | 'sent'
  from: string
  fromName: string
  to: string
  subject: string
  body: string
  at: number
}

export interface MailThread {
  id: string
  subject: string
  participants: string[]
  lastAt: number
  snippet: string
  messages: Omit<MailMessage, 'body'>[]
}

export type InvitationStatus = 'none' | 'pending' | 'accepted'
