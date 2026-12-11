import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useFlash } from '@/hooks/use-flash'
import { errorMessage, patchJSON } from '@/lib/api'
import { CONTACTS_PATH, type ContactDraft, contactDraftFrom, contactDraftProblem, contactPatchBody } from '@/lib/network'
import type { ContactDetail } from '@/lib/types'
import { ContactFields } from '@/views/network/contact-fields'

interface ContactDetailsFormProps {
  contact: ContactDetail
  roles: string[]
  channels: string[]
  onSaved: (next: ContactDetail) => Promise<void>
  onCancel: () => void
}

export function ContactDetailsForm({ contact, roles, channels, onSaved, onCancel }: ContactDetailsFormProps) {
  const flash = useFlash()
  const [draft, setDraft] = useState<ContactDraft>(() => contactDraftFrom(contact))
  const [saving, setSaving] = useState(false)
  const problem = contactDraftProblem(draft)

  const save = async () => {
    if (saving || problem !== null) return
    setSaving(true)
    try {
      const next = await patchJSON<ContactDetail>(`${CONTACTS_PATH}/${contact.id}`, contactPatchBody(draft))
      flash('Details saved.')
      await onSaved(next)
    } catch (error) {
      flash(errorMessage(error), true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <ContactFields idPrefix="edit-contact" draft={draft} roles={roles} channels={channels} onChange={setDraft} editing />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={saving || problem !== null} title={problem ?? undefined}>Save Details</Button>
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  )
}
