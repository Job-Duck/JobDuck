import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useFlash } from '@/hooks/use-flash'
import { errorMessage, postJSON } from '@/lib/api'
import {
  CONTACT_ENTRY_KINDS, type ContactEntryDraft, type ContactEntryKind, NO_VALUE, contactChannelLabel, contactEntryBody,
  contactEventLabel, contactEventsPath, emptyEntryDraft,
} from '@/lib/network'
import type { ContactDetail } from '@/lib/types'
import { FilterSelect } from '@/views/network/filter-select'

const BODY_PLACEHOLDERS: Record<ContactEntryKind, string> = {
  sent: 'The message you sent',
  reply: 'Their reply, as they wrote it',
  connected: 'Anything worth keeping (optional)',
  note: 'Anything worth keeping',
}

interface ContactEntryFormProps {
  contact: ContactDetail
  channels: string[]
  onSaved: (next: ContactDetail) => Promise<void>
}

export function ContactEntryForm({ contact, channels, onSaved }: ContactEntryFormProps) {
  const flash = useFlash()
  const [draft, setDraft] = useState<ContactEntryDraft>(() => emptyEntryDraft(contact.channel))
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<ContactEntryDraft>) => setDraft((current) => ({ ...current, ...patch }))
  const kindItems = CONTACT_ENTRY_KINDS.map((value) => ({ value, label: contactEventLabel(value) }))
  const channelItems = [{ value: NO_VALUE, label: 'None' }, ...channels.map((value) => ({ value, label: contactChannelLabel(value) }))]
  const needsBody = draft.kind === 'note' && draft.body.trim() === ''

  const save = async () => {
    if (saving || needsBody) return
    setSaving(true)
    try {
      const next = await postJSON<ContactDetail>(contactEventsPath(contact.id), contactEntryBody(draft))
      setDraft(emptyEntryDraft(next.channel))
      flash(`${contactEventLabel(draft.kind)} added to the timeline.`)
      await onSaved(next)
    } catch (error) {
      flash(errorMessage(error), true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="contact-entry-kind" className="text-muted-foreground">Kind</Label>
          <FilterSelect
            id="contact-entry-kind"
            label="Kind"
            items={kindItems}
            value={draft.kind}
            onChange={(kind) => set({ kind: kind as ContactEntryKind })}
          />
        </div>
        {draft.kind !== 'note' && (
          <div className="space-y-1.5">
            <Label htmlFor="contact-entry-channel" className="text-muted-foreground">Channel</Label>
            <FilterSelect
              id="contact-entry-channel"
              label="Channel"
              items={channelItems}
              value={draft.channel}
              onChange={(channel) => set({ channel })}
            />
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="contact-entry-body" className="text-muted-foreground">Text</Label>
        <Textarea
          id="contact-entry-body"
          rows={3}
          placeholder={BODY_PLACEHOLDERS[draft.kind]}
          value={draft.body}
          onChange={(event) => set({ body: event.target.value })}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="contact-entry-when" className="text-muted-foreground">When</Label>
        <Input
          id="contact-entry-when"
          type="datetime-local"
          aria-describedby="contact-entry-when-hint"
          value={draft.occurredAt}
          onChange={(event) => set({ occurredAt: event.target.value })}
        />
        <p id="contact-entry-when-hint" className="text-xs text-muted-foreground">Leave blank for now.</p>
      </div>
      <Button type="submit" size="sm" disabled={saving || needsBody}>Add Entry</Button>
    </form>
  )
}
