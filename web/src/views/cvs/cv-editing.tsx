import { useEffect, useState } from 'react'
import { PencilIcon } from 'lucide-react'
import { CvSheet } from '@/components/resume/cv-sheet'
import { ResumeEditor } from '@/components/resume/resume-editor'
import { Button } from '@/components/ui/button'
import { errorMessage, postJSON } from '@/lib/api'
import { cleanDocument, cvEditsPath, sameDocument } from '@/lib/cv-edit'
import type { CvSummary, Paper, ResumeJSON } from '@/lib/cvs'

/** Asks before the tab closes or reloads while `dirty`. */
export function useConfirmLeave(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    const onUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty])
}

/** Whether the draft differs from the CV's saved text. */
export const draftDirty = (draft: ResumeJSON | null, saved: ResumeJSON | null) =>
  draft !== null && saved !== null && !sameDocument(draft, saved)

/** Editing one CV into a new one: the draft (null when not editing), and Save, which adds the edited copy. */
export function useCvDraft(id: CvSummary['id'], onSaved: (id: number) => void) {
  const [draft, setDraft] = useState<ResumeJSON | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const edit = (saved: ResumeJSON) => setDraft(structuredClone(saved))
  const cancel = () => {
    setDraft(null)
    setSaveError(null)
  }
  const save = async () => {
    if (!draft) return
    setSaving(true)
    setSaveError(null)
    try {
      const result = await postJSON<{ id: number }>(cvEditsPath(id), { document: cleanDocument(draft) })
      setDraft(null)
      onSaved(result.id)
    } catch (failure) {
      setSaveError(errorMessage(failure))
    } finally {
      setSaving(false)
    }
  }
  return { draft, setDraft, saving, saveError, edit, cancel, save }
}

export type CvDraft = ReturnType<typeof useCvDraft>

export function EditButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onClick}>
      <PencilIcon data-icon="inline-start" />
      Edit
    </Button>
  )
}

export function DraftButtons({ draft, dirty }: { draft: CvDraft; dirty: boolean }) {
  return (
    <>
      <Button type="button" variant="ghost" size="sm" disabled={draft.saving} onClick={draft.cancel}>Cancel</Button>
      <Button type="button" size="sm" disabled={draft.saving || !dirty} onClick={() => void draft.save()}>
        {draft.saving ? 'Saving…' : 'Save'}
      </Button>
    </>
  )
}

export function DraftEditor({ draft, resume, paper, hint }: { draft: CvDraft; resume: ResumeJSON; paper: Paper; hint?: string }) {
  return (
    <>
      <p className="text-sm text-muted-foreground" role="status">
        {draft.saveError
          ? <span className="text-destructive">{draft.saveError}</span>
          : 'Editing: click any text on the sheet to change it, and drag the handles or use the arrows to reorder. Save keeps '
            + `this CV as it was and adds the edited copy.${hint ? ` ${hint}` : ''}`}
      </p>
      <div className="overflow-x-auto rounded-lg bg-muted px-4 py-4 sm:px-10 sm:py-6">
        <CvSheet resume={resume} paper={paper}>
          <ResumeEditor value={resume} onChange={draft.setDraft} />
        </CvSheet>
      </div>
    </>
  )
}
