import { useState } from 'react'
import { AlertCircleIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { ApiError, errorMessage, postJSON } from '@/lib/api'
import {
  CONTACTS_PATH, type ContactDraft, contactDraftProblem, emptyContactDraft, existingContactId, newContactBody,
} from '@/lib/network'
import type { CreatedContact } from '@/lib/types'
import { ContactFields } from '@/views/network/contact-fields'

interface AddContactDialogProps {
  open: boolean
  roles: string[]
  channels: string[]
  onClose: () => void
  onAdded: (id: number) => Promise<void>
  onOpenExisting: (id: number) => void
}

export function AddContactDialog({ open, onClose, ...form }: AddContactDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {open && <AddContactForm {...form} />}
      </DialogContent>
    </Dialog>
  )
}

function AddContactForm({ roles, channels, onAdded, onOpenExisting }: Omit<AddContactDialogProps, 'open' | 'onClose'>) {
  const [draft, setDraft] = useState<ContactDraft>(emptyContactDraft)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [existingId, setExistingId] = useState<number | null>(null)
  const problem = contactDraftProblem(draft)

  const submit = async () => {
    if (problem !== null || busy) return
    setBusy(true)
    setError(null)
    setExistingId(null)
    try {
      const created = await postJSON<CreatedContact>(CONTACTS_PATH, newContactBody(draft))
      await onAdded(created.id)
    } catch (failure) {
      const existing = failure instanceof ApiError ? existingContactId(failure.data) : null
      if (existing !== null) setExistingId(existing)
      else setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <DialogHeader>
        <DialogTitle>Add Contact</DialogTitle>
        <DialogDescription>
          Track someone you found or already know: a recruiter, a hiring manager, a founder or a referrer.
        </DialogDescription>
      </DialogHeader>
      <ContactFields idPrefix="add-contact" draft={draft} roles={roles} channels={channels} onChange={setDraft} />
      {existingId !== null && (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <span>Already tracked</span>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenExisting(existingId)}>Open Contact</Button>
        </div>
      )}
      {error && (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={problem !== null || busy} title={problem ?? undefined}>Add Contact</Button>
      </DialogFooter>
    </form>
  )
}
