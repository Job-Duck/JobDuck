import { ContactStatusBadge } from '@/components/status-badge'
import { hashFor } from '@/lib/routing'
import { contactChannelLabel, contactRoleLabel, contactSection } from '@/lib/network'
import type { ApplicationContact } from '@/lib/types'

export function ApplicationContacts({ contacts }: { contacts: ApplicationContact[] }) {
  return (
    <section className="space-y-3" aria-labelledby="application-contacts">
      <h3 id="application-contacts" className="text-sm font-medium">Contacts</h3>
      {contacts.length === 0 ? (
        <p className="text-muted-foreground">No contacts for this application yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {contacts.map((contact) => (
            <li key={contact.id}>
              <a
                href={hashFor({ view: 'network', section: contactSection(contact.id) })}
                className="flex items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-muted/50"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{contact.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[contactRoleLabel(contact.role), contact.channel ? contactChannelLabel(contact.channel) : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <ContactStatusBadge status={contact.status} />
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
