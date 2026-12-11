import { useEffect, useMemo, useState } from 'react'
import { AlertCircleIcon } from 'lucide-react'
import { FieldControl } from '@/components/fields/field-control'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { errorMessage, fetchJSON, isConflict, putJSON } from '@/lib/api'
import { PROFILE_DOC, SETTINGS_DOC } from '@/lib/docs'
import { changedFields, type Draft } from '@/lib/forms'
import { answerTarget, applicationCount } from '@/lib/pending-groups'
import type { PendingGroup } from '@/lib/types'
import { isAnswered } from '../../../../src/engine/profile/profile-fields'

interface StoredDoc {
  doc: Draft
  revision: string
}

const ANSWER_FORM_NAME = 'answer-once'
const STALE_ANSWER = 'This changed elsewhere since you opened it, perhaps by your agent. Close this and answer again.'

async function loadDoc(store: 'profile' | 'permissions'): Promise<StoredDoc> {
  if (store === 'profile') {
    const view = await fetchJSON<{ fields: Draft; revision: string }>(PROFILE_DOC.url)
    return { doc: view.fields, revision: view.revision }
  }
  const view = await fetchJSON<{ permissions: Draft; revision: string }>(SETTINGS_DOC.url)
  return { doc: view.permissions, revision: view.revision }
}

function saveDoc(store: 'profile' | 'permissions', original: StoredDoc, next: Draft) {
  return store === 'profile'
    ? putJSON(PROFILE_DOC.url, { fields: changedFields(next, original.doc), revision: original.revision })
    : putJSON(SETTINGS_DOC.url, { permissions: next, revision: original.revision })
}

interface AnswerOnceDialogProps {
  group: PendingGroup | null
  onClose: () => void
  onAnswered: (group: PendingGroup) => Promise<void> | void
}

export function AnswerOnceDialog({ group, onClose, onAnswered }: AnswerOnceDialogProps) {
  return (
    <Dialog open={group !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        {group?.key && <AnswerForm key={group.key} group={group} answerKey={group.key} onAnswered={onAnswered} />}
      </DialogContent>
    </Dialog>
  )
}

function AnswerForm({ group, answerKey, onAnswered }: {
  group: PendingGroup
  answerKey: string
  onAnswered: AnswerOnceDialogProps['onAnswered']
}) {
  const target = useMemo(() => answerTarget(answerKey), [answerKey])
  const [stored, setStored] = useState<StoredDoc | null>(null)
  const [value, setValue] = useState<unknown>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    loadDoc(target.store).then((loaded) => {
      if (!current) return
      setStored(loaded)
      setValue(target.read(loaded.doc))
    }, (failure: unknown) => { if (current) setError(errorMessage(failure)) })
    return () => { current = false }
  }, [target])

  const ready = stored !== null && isAnswered(value) && !busy

  const submit = async () => {
    if (!stored || !ready) return
    setBusy(true)
    setError(null)
    try {
      await saveDoc(target.store, stored, target.write(stored.doc, value))
      await onAnswered(group)
    } catch (failure) {
      setError(isConflict(failure) ? STALE_ANSWER : errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <DialogHeader>
        <DialogTitle>Answer Once: {target.field.label}</DialogTitle>
        <DialogDescription>
          {applicationCount(group.count)} wait on this answer. It is saved to your {target.store === 'profile' ? 'profile' : 'application answers'},
          and the agent uses it for these and every later form.
        </DialogDescription>
      </DialogHeader>
      {stored ? (
        <FieldControl formName={ANSWER_FORM_NAME} field={target.field} value={value} onChange={setValue} />
      ) : (!error && <Skeleton className="h-9 w-full" />)}
      {error && (
        <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
        <Button type="submit" disabled={!ready}>Save Answer</Button>
      </DialogFooter>
    </form>
  )
}
