import { useState } from 'react'
import { AlertCircleIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { errorMessage } from '@/lib/api'
import {
  AGENT_READS_HINT, JOB_DESCRIPTION_ACCEPT, JOB_DESCRIPTION_MAX_MIB, JOB_SOURCES, JOB_SOURCE_LABELS, type JobSource, MANUAL_STATUSES,
  MANUAL_STATUS_LABELS, type ManualApplicationDraft, type ManualStatus, draftProblem, emptyDraft, existingApplicationId, pdfProblem,
  withSource,
} from '@/lib/manual-application'
import { dateInputValue } from '@/lib/stages'
import { addApplication } from '@/lib/upload'
import { Choice } from '@/views/applications/stage-fields'

interface AddApplicationDialogProps {
  open: boolean
  onClose: () => void
  onCreated: (id: number) => Promise<void>
  onOpenExisting: (id: number) => void
}

export function AddApplicationDialog({ open, onClose, onCreated, onOpenExisting }: AddApplicationDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        {open && <AddApplicationForm onCreated={onCreated} onOpenExisting={onOpenExisting} />}
      </DialogContent>
    </Dialog>
  )
}

function AddApplicationForm({ onCreated, onOpenExisting }: Pick<AddApplicationDialogProps, 'onCreated' | 'onOpenExisting'>) {
  const [draft, setDraft] = useState<ManualApplicationDraft>(() => emptyDraft(dateInputValue(new Date().toISOString())))
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [existingId, setExistingId] = useState<number | null>(null)
  const set = (patch: Partial<ManualApplicationDraft>) => setDraft((current) => ({ ...current, ...patch }))
  const fileError = pdfProblem(file)
  const problem = draftProblem(draft, file)
  const chooseSource = (source: JobSource) => {
    setDraft((current) => withSource(current, source))
    setFile(null)
  }

  const submit = async () => {
    if (problem !== null || busy) return
    setBusy(true)
    setError(null)
    setExistingId(null)
    try {
      const { id } = await addApplication(draft, file)
      await onCreated(id)
    } catch (failure) {
      const existing = existingApplicationId(failure)
      if (existing !== null) setExistingId(existing)
      else setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); void submit() }}>
      <DialogHeader>
        <DialogTitle>Add Application</DialogTitle>
        <DialogDescription>
          Track a job you found yourself, from its URL or its job description PDF.
        </DialogDescription>
      </DialogHeader>
      <ToggleGroup
        variant="outline"
        size="sm"
        spacing={0}
        value={[draft.source]}
        onValueChange={(value: string[]) => { const next = value[0] as JobSource | undefined; if (next) chooseSource(next) }}
        aria-label="Add From"
      >
        {JOB_SOURCES.map((source) => <ToggleGroupItem key={source} value={source}>{JOB_SOURCE_LABELS[source]}</ToggleGroupItem>)}
      </ToggleGroup>
      {draft.source === 'url'
        ? (
          <div className="space-y-1.5">
            <Label htmlFor="add-url">{JOB_SOURCE_LABELS.url}</Label>
            <Input
              id="add-url"
              type="url"
              placeholder="https://"
              aria-describedby="add-source-hint"
              value={draft.url}
              onChange={(event) => set({ url: event.target.value })}
            />
            <p id="add-source-hint" className="text-xs text-muted-foreground">{AGENT_READS_HINT}</p>
          </div>
        )
        : (
          <div className="space-y-1.5">
            <Label htmlFor="add-pdf">{JOB_SOURCE_LABELS.pdf}</Label>
            <Input
              id="add-pdf"
              type="file"
              accept={JOB_DESCRIPTION_ACCEPT}
              aria-describedby="add-source-hint"
              aria-invalid={fileError !== null || undefined}
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            {fileError && <p className="text-xs text-destructive">{fileError}</p>}
            <p id="add-source-hint" className="text-xs text-muted-foreground">
              {AGENT_READS_HINT} PDFs up to {JOB_DESCRIPTION_MAX_MIB} MB.
            </p>
          </div>
        )}
      <div className="grid grid-cols-2 gap-2">
        <Choice
          id="add-status"
          label="Status"
          value={draft.status}
          options={MANUAL_STATUSES}
          format={(status) => MANUAL_STATUS_LABELS[status as ManualStatus]}
          onChange={(status) => set({ status: status as ManualStatus })}
        />
        {draft.status === 'applied' && (
          <div className="space-y-1.5">
            <Label htmlFor="add-applied-at" className="text-muted-foreground">Date Applied</Label>
            <Input
              id="add-applied-at"
              type="date"
              required
              value={draft.appliedAt}
              onChange={(event) => set({ appliedAt: event.target.value })}
            />
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="add-note">How You Applied</Label>
        <Textarea
          id="add-note"
          rows={3}
          placeholder="Company site, a referral, an email to the recruiter…"
          value={draft.note}
          onChange={(event) => set({ note: event.target.value })}
        />
      </div>
      {existingId !== null && (
        <div role="alert" className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          <span>Already tracked</span>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenExisting(existingId)}>Open Application</Button>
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
        <Button type="submit" disabled={problem !== null || busy} title={problem ?? undefined}>Add Application</Button>
      </DialogFooter>
    </form>
  )
}
