import { type ReactNode, useEffect, useState } from 'react'
import { ExternalLinkIcon, PencilIcon } from 'lucide-react'
import { ContactStatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { useFlash } from '@/hooks/use-flash'
import { POLL_MS, isVisible } from '@/hooks/use-visible-poll'
import { errorMessage, fetchJSON, putJSON } from '@/lib/api'
import { safeUrl } from '@/lib/format'
import {
  CONTACTS_PATH, contactChannelLabel, contactDegreeLabel, contactRoleLabel, contactStatusLabel, contactWarmthLabel, tieKindLabel,
} from '@/lib/network'
import type { ContactDetail, ContactTie } from '@/lib/types'
import { ContactDetailsForm } from '@/views/network/contact-details-form'
import { ContactEntryForm } from '@/views/network/contact-entry-form'
import { ContactTimeline } from '@/views/network/contact-timeline'
import { FilterSelect } from '@/views/network/filter-select'

const NOTE_MAX = 2000

const fetchContact = (id: number) => fetchJSON<ContactDetail>(`${CONTACTS_PATH}/${id}`)

interface ContactSheetProps {
  id: number | null
  statuses: string[]
  roles: string[]
  channels: string[]
  onClose: () => void
  onChanged: () => Promise<void>
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

function ContactTies({ ties }: { ties: ContactTie[] }) {
  if (ties.length === 0) return <p className="text-sm text-muted-foreground">No ties recorded. This contact is cold.</p>
  return (
    <ul className="space-y-3" aria-label="Ties">
      {ties.map((tie) => (
        <li key={tie.id} className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-2">
            <span className="text-sm font-medium">{tieKindLabel(tie.kind)}</span>
            {tie.via && <span className="text-xs text-muted-foreground">via {tie.via}</span>}
          </div>
          <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{tie.evidence}</p>
        </li>
      ))}
    </ul>
  )
}

export function ContactSheet({ id, statuses, roles, channels, onClose, onChanged }: ContactSheetProps) {
  const flash = useFlash()
  const [detail, setDetail] = useState<ContactDetail | null>(null)
  const [draft, setDraft] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState(false)
  const [resetFor, setResetFor] = useState(id)

  if (resetFor !== id) {
    setResetFor(id)
    setDetail(null)
    setDraft(null)
    setNote('')
    setEditing(false)
  }

  useEffect(() => {
    if (id === null) return
    fetchContact(id).then(setDetail, (error: unknown) => {
      flash(errorMessage(error), true)
      onClose()
    })
    const timer = setInterval(() => {
      if (isVisible()) fetchContact(id).then(setDetail, () => undefined)
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [id, flash, onClose])

  const contact = detail?.id === id ? detail : null
  const status = draft ?? contact?.status ?? ''
  const changed = contact !== null && draft !== null && draft !== contact.status

  const save = async () => {
    if (!contact || !changed) return
    setSaving(true)
    try {
      const next = await putJSON<ContactDetail>(`${CONTACTS_PATH}/${contact.id}/status`, { status, note: note.trim() || null })
      setDetail(next)
      setDraft(null)
      setNote('')
      flash(`Status set to ${contactStatusLabel(next.status)}.`)
      await onChanged()
    } catch (error) {
      flash(errorMessage(error), true)
    } finally {
      setSaving(false)
    }
  }

  const saved = async (next: ContactDetail) => {
    setDetail(next)
    setEditing(false)
    await onChanged()
  }

  const statusItems = statuses.map((value) => ({ value, label: contactStatusLabel(value) }))
  const application = contact && contact.application_id !== null
    ? [contact.application_company, contact.application_title].filter(Boolean).join(' — ')
    : ''

  return (
    <Sheet open={id !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <SheetContent className="w-full gap-0 overflow-y-auto sm:max-w-lg">
        <SheetHeader className="pr-10">
          <SheetTitle className="flex flex-wrap items-center gap-2">
            {contact ? contact.name : 'Loading…'}
            {contact && <ContactStatusBadge status={contact.status} />}
          </SheetTitle>
          <SheetDescription>
            {contact ? [contactRoleLabel(contact.role), contact.company].filter(Boolean).join(' · ') : ''}
          </SheetDescription>
          {contact && safeUrl(contact.profile_url) && (
            <a
              href={contact.profile_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex w-fit items-center gap-1 pt-1 text-sm text-primary underline-offset-4 hover:underline"
            >
              Open Profile <ExternalLinkIcon className="size-3.5" aria-hidden />
            </a>
          )}
        </SheetHeader>
        {contact && (
          <div className="space-y-5 px-4 pb-6">
            <section className="space-y-3" aria-labelledby="contact-details">
              <div className="flex items-center justify-between gap-2">
                <h3 id="contact-details" className="text-sm font-medium">Details</h3>
                {!editing && (
                  <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
                    <PencilIcon data-icon="inline-start" aria-hidden />
                    Edit Details
                  </Button>
                )}
              </div>
              {editing
                ? (
                  <ContactDetailsForm
                    contact={contact}
                    roles={roles}
                    channels={channels}
                    onSaved={saved}
                    onCancel={() => setEditing(false)}
                  />
                )
                : (
                  <dl className="space-y-2">
                    <Detail label="Title">{contact.title ?? '—'}</Detail>
                    <Detail label="Warmth">{contactWarmthLabel(contact.warmth)}</Detail>
                    {contact.degree !== null && <Detail label="Degree">{contactDegreeLabel(contact.degree)}</Detail>}
                    {contact.department && <Detail label="Department">{contact.department}</Detail>}
                    {contact.team && <Detail label="Team">{contact.team}</Detail>}
                    <Detail label="Email">{contact.email ?? '—'}</Detail>
                    <Detail label="Channel">{contact.channel ? contactChannelLabel(contact.channel) : '—'}</Detail>
                    <Detail label="Application">{application || '—'}</Detail>
                    <Detail label="Relevance">
                      <span className="whitespace-pre-wrap">{contact.relevance ?? '—'}</span>
                    </Detail>
                  </dl>
                )}
            </section>
            <Separator />
            <section className="space-y-3" aria-labelledby="contact-ties">
              <h3 id="contact-ties" className="text-sm font-medium">Ties</h3>
              <ContactTies ties={contact.ties} />
            </section>
            <Separator />
            <section className="space-y-3" aria-labelledby="contact-status">
              <h3 id="contact-status" className="text-sm font-medium">Correct The Status</h3>
              <div className="space-y-1.5">
                <Label htmlFor="contact-status-select" className="text-muted-foreground">Status</Label>
                <FilterSelect id="contact-status-select" label="Status" items={statusItems} value={status} onChange={setDraft} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="contact-status-note" className="text-muted-foreground">Note</Label>
                <Textarea
                  id="contact-status-note"
                  rows={2}
                  maxLength={NOTE_MAX}
                  placeholder="Why the status changed (optional)"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>
              <Button type="button" size="sm" disabled={!changed || saving} onClick={() => void save()}>
                Save Status
              </Button>
            </section>
            <Separator />
            <section className="space-y-3" aria-labelledby="contact-entry">
              <h3 id="contact-entry" className="text-sm font-medium">Add Entry</h3>
              <ContactEntryForm key={contact.id} contact={contact} channels={channels} onSaved={saved} />
            </section>
            <Separator />
            <section className="space-y-3" aria-labelledby="contact-timeline">
              <h3 id="contact-timeline" className="text-sm font-medium">Timeline</h3>
              <ContactTimeline events={contact.events} />
            </section>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
