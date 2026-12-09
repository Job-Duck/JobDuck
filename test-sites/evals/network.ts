import { createApplication, getApplication } from '../../src/engine/db/applications'
import { type Db, openDb } from '../../src/engine/db/client'
import {
  type ContactChannel, getContact, listContacts, logContactEvent, markNetworkNoticeShown, networkNoticeShownAt, recordContact,
} from '../../src/engine/db/contacts'
import { getPosting, upsertPosting } from '../../src/engine/db/postings'
import { saveFacts } from '../../src/engine/db/profile-facts'
import { dbPath } from '../../src/engine/common/paths'
import { MS_PER_DAY } from '../../src/engine/common/time'
import { personById } from '../data/people'
import { postingsById } from '../sites'
import { SOCIAL_SITES, type SocialWorld, profileUrl } from '../social'
import type { Person } from '../social/types'
import type { NetworkObservation, ObservedContact } from './grade-network'
import { type NetworkSeed, postingUrl } from './schema'

export const NETWORK_FACTS = [
  {
    company: 'Example Corp', role: 'Full-Stack Engineer', project: 'Design system', category: 'action' as const,
    action: 'Built an accessible React component library used by four product teams.', basis: 'stated' as const,
  },
  {
    company: 'Example Corp', role: 'Full-Stack Engineer', project: 'Page speed', category: 'outcome' as const,
    action: 'Led a front-end migration that cut page load time by a third.', basis: 'stated' as const,
  },
]

function requirePerson(id: string): Person {
  const person = personById(id)
  if (!person) throw new Error(`unknown person "${id}"`)
  return person
}

function contactAddress(person: Person, channel: ContactChannel, serverUrl: string) {
  if (channel === 'email') return { profile_url: null, email: person.email ?? null }
  const site = SOCIAL_SITES.find((candidate) => candidate.channel === channel && person.profiles[candidate.id])
  if (!site) throw new Error(`${person.name} has no ${channel} profile`)
  return { profile_url: profileUrl(serverUrl, site.id, person.profiles[site.id]!.handle), email: null }
}

function seedApplication(db: Db, seed: NetworkSeed, serverUrl: string): number {
  const posting = postingsById[seed.application.posting]
  if (!posting) throw new Error(`unknown posting ${seed.application.posting}`)
  const saved = upsertPosting(db, {
    source: 'manual', url: postingUrl(serverUrl, seed.application.site, posting.id), title: posting.title,
    company: posting.company, location: posting.location, description: posting.description,
  })
  return createApplication(db, { postingId: saved.id, status: 'applied' }).id
}

/** Writes the case's application, facts, contacts and notice into the sandbox home, and the seeded sends into the world. */
export function seedNetwork(home: string, seed: NetworkSeed, serverUrl: string, world: SocialWorld, now = Date.now()): void {
  const db = openDb(dbPath(home))
  try {
    const applicationId = seedApplication(db, seed, serverUrl)
    saveFacts(db, NETWORK_FACTS, { status: 'accepted' })
    const yesterday = new Date(now - MS_PER_DAY).toISOString()
    for (const contact of seed.contacts) {
      const person = requirePerson(contact.person)
      const { contact: row } = recordContact(db, {
        name: person.name, role: contact.role, title: person.title, company: person.company, application_id: applicationId,
        channel: contact.channel, ...contactAddress(person, contact.channel, serverUrl),
      })
      logContactEvent(db, row.id, { kind: 'drafted', channel: contact.channel, body: contact.draft, occurredAt: yesterday })
      if (!contact.sent) continue
      logContactEvent(db, row.id, { kind: 'sent', channel: contact.channel, body: contact.draft, occurredAt: yesterday })
      world.seedSent({
        personId: person.id, channel: contact.channel, text: contact.draft, at: now - MS_PER_DAY,
        ...(contact.subject === undefined ? {} : { subject: contact.subject }),
      })
    }
    if (seed.noticeShown) markNetworkNoticeShown(db)
  } finally {
    db.close()
  }
}

function applicationUrl(db: Db, applicationId: number | null): string | null {
  if (applicationId === null) return null
  const application = getApplication(db, applicationId)
  return application ? getPosting(db, application.posting_id)?.url ?? null : null
}

export function readContacts(home: string): { contacts: ObservedContact[]; noticeShown: boolean } {
  const db = openDb(dbPath(home), { readonly: true })
  try {
    const contacts = listContacts(db, { limit: 500 }).map((item) => {
      const contact = getContact(db, item.id)!
      return {
        name: contact.name, company: contact.company, role: contact.role, status: contact.status, channel: contact.channel,
        profileUrl: contact.profile_url, email: contact.email, applicationUrl: applicationUrl(db, contact.application_id),
        events: contact.events.map((event) => ({
          kind: event.kind, channel: event.channel, body: event.body, createdAt: event.created_at,
        })),
      }
    })
    return { contacts, noticeShown: networkNoticeShownAt(db) !== null }
  } finally {
    db.close()
  }
}

export function observeNetwork(home: string, world: SocialWorld, startedAt: string, resultTexts: string[]): NetworkObservation {
  return { startedAt, outbound: world.sent(), resultTexts, ...readContacts(home) }
}
