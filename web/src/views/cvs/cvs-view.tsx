import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { ExternalLinkIcon, FileTextIcon, PencilIcon } from 'lucide-react'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import { CvSheet } from '@/components/resume/cv-sheet'
import { PaperSelect, usePaper } from '@/components/resume/paper-select'
import { PrintCvButton } from '@/components/resume/print-cv-button'
import { ResumeEditor } from '@/components/resume/resume-editor'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCv } from '@/hooks/use-cv'
import { useRefreshOnActive } from '@/hooks/use-refresh-on-active'
import { errorMessage, fetchJSON, postJSON } from '@/lib/api'
import { canEditCv, cleanDocument, cvEditsPath, sameDocument } from '@/lib/cv-edit'
import { CURRENT_CV_ID, type CvSummary, type ResumeJSON, cvKindLabel, cvTitle, fileName, isPdfFile, uploadedCvUrl } from '@/lib/cvs'
import { day } from '@/lib/format'
import { cn } from '@/lib/utils'

type CvId = CvSummary['id']

function EmptyState() {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-20 text-center">
      <FileTextIcon className="size-10 text-muted-foreground/40" aria-hidden />
      <h2 className="text-base font-medium">No CVs Yet</h2>
      <p className="max-w-xs text-sm text-muted-foreground">
        Ask your agent to import your resume or write a CV, and every saved CV shows up here.
      </p>
    </div>
  )
}

const listDetail = (cv: CvSummary) => {
  if (cv.kind === 'current') return 'Built from your profile now'
  if (cv.kind === 'uploaded') return `Imported ${day(cv.created_at)}`
  return [day(cv.created_at), cv.file_path ? fileName(cv.file_path) : null].filter(Boolean).join(' · ')
}

function CvList({ cvs, selected, onSelect }: { cvs: CvSummary[]; selected: CvId | null; onSelect: (id: CvId) => void }) {
  return (
    <nav aria-label="CVs" className="space-y-1">
      {cvs.map((cv) => (
        <button
          key={cv.id}
          type="button"
          aria-current={cv.id === selected ? 'true' : undefined}
          onClick={() => onSelect(cv.id)}
          className={cn(
            'flex w-full flex-col items-start gap-1 rounded-lg border border-transparent px-3 py-2 text-start text-sm hover:bg-muted',
            cv.id === selected && 'border-border bg-muted',
          )}
        >
          <span className="flex w-full items-center justify-between gap-2">
            <span className="truncate font-medium">{cvTitle(cv)}</span>
            <KindBadges cv={cv} />
          </span>
          <span className="w-full truncate text-xs text-muted-foreground">{listDetail(cv)}</span>
        </button>
      ))}
    </nav>
  )
}

function KindBadges({ cv }: { cv: CvSummary }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {cv.edited_by && <Badge variant="outline">Edited</Badge>}
      <Badge variant={cv.kind === 'current' ? 'default' : 'secondary'}>{cvKindLabel(cv.kind)}</Badge>
    </span>
  )
}

function PreviewHeader({ cv, children }: { cv: CvSummary; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex min-w-0 items-center gap-2 text-base font-medium">
        <span className="truncate">{cvTitle(cv)}</span>
        <KindBadges cv={cv} />
      </h2>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  )
}

/** An uploaded resume as the original file: a PDF inline from the same origin, any other type as a link that opens it. */
function UploadedPreview({ cv }: { cv: CvSummary }) {
  const url = uploadedCvUrl(cv.sha256 ?? '')
  const name = fileName(cv.file_path ?? cvTitle(cv))
  const open = (
    <a href={url} target="_blank" rel="noopener" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
      <ExternalLinkIcon data-icon="inline-start" />
      Open File
    </a>
  )
  return (
    <div className="space-y-4">
      <PreviewHeader cv={cv}>{open}</PreviewHeader>
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <FileTextIcon className="size-4 shrink-0" aria-hidden="true" />
        <span className="truncate" title={cv.file_path ?? undefined}>{name}</span>
        <span>· Imported {day(cv.created_at)}</span>
      </p>
      {isPdfFile(cv.file_path)
        ? <iframe src={url} title={name} className="h-[80svh] w-full rounded-lg border bg-white" />
        : (
          <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground">
            This file can't be shown here. Use Open File to view it.
          </p>
        )}
    </div>
  )
}

/** Asks before the tab closes or reloads while `dirty`. */
function useConfirmLeave(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    const onUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty])
}

interface CvPreviewProps {
  id: CvId
  active: boolean
  onSaved: (id: number) => void
  onDirtyChange: (dirty: boolean) => void
}

function CvPreview({ id, active, onSaved, onDirtyChange }: CvPreviewProps) {
  const [draft, setDraft] = useState<ResumeJSON | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const { cv, error, retry } = useCv(id, { live: id === CURRENT_CV_ID && active && draft === null })
  const [paper, setPaper] = usePaper()
  const dirty = draft !== null && cv !== null && !sameDocument(draft, cv.resume)

  useConfirmLeave(dirty)
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])

  if (error) return <LoadError message={error} onRetry={retry} />
  if (!cv) return <Skeleton className="h-[600px] w-full" />

  const cancel = () => {
    setDraft(null)
    setSaveError(null)
  }
  const save = async () => {
    if (!draft) return
    setSaving(true)
    setSaveError(null)
    try {
      const saved = await postJSON<{ id: number }>(cvEditsPath(id), { document: cleanDocument(draft) })
      setDraft(null)
      onSaved(saved.id)
    } catch (failure) {
      setSaveError(errorMessage(failure))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <PreviewHeader cv={cv.cv}>
        {draft === null
          ? (
            <>
              <PaperSelect paper={paper} onChange={setPaper} />
              <PrintCvButton resume={cv.resume} paper={paper} />
              {canEditCv(cv.cv) && (
                <Button type="button" variant="outline" size="sm" onClick={() => setDraft(structuredClone(cv.resume))}>
                  <PencilIcon data-icon="inline-start" />
                  Edit
                </Button>
              )}
            </>
          )
          : (
            <>
              <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={cancel}>Cancel</Button>
              <Button type="button" size="sm" disabled={saving || !dirty} onClick={() => void save()}>
                {saving ? 'Saving…' : 'Save'}
              </Button>
            </>
          )}
      </PreviewHeader>
      {draft !== null && (
        <p className="text-sm text-muted-foreground" role="status">
          {saveError
            ? <span className="text-destructive">{saveError}</span>
            : 'Editing: click any text on the sheet to change it, and drag the handles or use the arrows to reorder. Save keeps '
              + 'this CV as it was and adds the edited copy.'}
        </p>
      )}
      {cv.file && (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <FileTextIcon className="size-4 shrink-0" aria-hidden="true" />
          <span className="truncate" title={cv.file.path}>{fileName(cv.file.path)}</span>
        </p>
      )}
      {draft === null
        ? (
          <div className="rounded-lg bg-muted p-4 sm:p-6">
            <CvSheet resume={cv.resume} paper={paper} fit />
          </div>
        )
        : (
          <div className="overflow-x-auto rounded-lg bg-muted px-4 py-4 sm:px-20 sm:py-6">
            <CvSheet resume={draft} paper={paper}>
              <ResumeEditor value={draft} onChange={setDraft} />
            </CvSheet>
          </div>
        )}
    </div>
  )
}

export function CvsView({ active }: { active: boolean }) {
  const [cvs, setCvs] = useState<CvSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<CvId | null>(null)
  const [dirty, setDirty] = useState(false)
  const [leavingFor, setLeavingFor] = useState<CvId | null>(null)

  const refresh = useCallback(async () => {
    try {
      const { cvs: rows } = await fetchJSON<{ cvs: CvSummary[] }>('/api/cvs')
      setCvs(rows)
      setError(null)
      setSelected((current) => (current !== null && rows.some((row) => row.id === current) ? current : (rows[0]?.id ?? null)))
    } catch (failure) {
      setError(errorMessage(failure))
    }
  }, [])

  useRefreshOnActive(refresh, active)

  const onSaved = useCallback((id: number) => {
    void refresh().then(() => setSelected(id))
  }, [refresh])
  const select = (id: CvId) => {
    if (id === selected) return
    if (dirty) setLeavingFor(id)
    else setSelected(id)
  }

  if (error && !cvs) return <LoadError message={error} onRetry={() => void refresh()} />
  if (!cvs) return <LoadSkeleton />
  if (cvs.length === 0) return <EmptyState />
  const chosen = cvs.find((cv) => cv.id === selected) ?? null
  return (
    <div className="grid gap-6 @3xl/content:grid-cols-[16rem_1fr]">
      <CvList cvs={cvs} selected={selected} onSelect={select} />
      {chosen && (chosen.kind === 'uploaded'
        ? <UploadedPreview cv={chosen} />
        : <CvPreview key={chosen.id} id={chosen.id} active={active} onSaved={onSaved} onDirtyChange={setDirty} />)}
      <AlertDialog open={leavingFor !== null} onOpenChange={(open) => { if (!open) setLeavingFor(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard Your Edits?</AlertDialogTitle>
            <AlertDialogDescription>
              This CV has edits you haven't saved. Opening another CV discards them.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep Editing</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setDirty(false)
                setSelected(leavingFor)
                setLeavingFor(null)
              }}
            >
              Discard Edits
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
