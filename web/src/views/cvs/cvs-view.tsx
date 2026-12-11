import { type ReactNode, useCallback, useEffect, useState } from 'react'
import { ExternalLinkIcon, FileTextIcon, SparklesIcon, StarIcon, StarOffIcon } from 'lucide-react'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import { CvSheet } from '@/components/resume/cv-sheet'
import { PageTour } from '@/components/page-tour'
import { PaperSelect, usePaper } from '@/components/resume/paper-select'
import { PrintCvButton } from '@/components/resume/print-cv-button'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCv } from '@/hooks/use-cv'
import { type SavedCv, useCvAgentRun } from '@/hooks/use-cv-agent-run'
import { useRefreshOnActive } from '@/hooks/use-refresh-on-active'
import { deleteJSON, errorMessage, fetchJSON, putJSON } from '@/lib/api'
import { canEditCv } from '@/lib/cv-edit'
import { CURRENT_CV_ID, type CvSummary, cvTitle, fileName, isPdfFile, uploadedCvUrl } from '@/lib/cvs'
import { day } from '@/lib/format'
import { cn } from '@/lib/utils'
import { CvAgentRunStatus } from './cv-agent-run-status'
import { KindBadges } from './cv-badges'
import { CvComparison } from './cv-comparison'
import { DraftButtons, DraftEditor, EditButton, draftDirty, useConfirmLeave, useCvDraft } from './cv-editing'
import { TailorJobPicker } from './tailor-job-picker'

export const BASE_CV_PATH = '/api/cvs/base'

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
    <nav aria-label="CVs" data-tour="cvs-list" className="space-y-1">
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

function PreviewHeader({ cv, children }: { cv: CvSummary; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex min-w-0 items-center gap-2 text-base font-medium">
        <span className="truncate">{cvTitle(cv)}</span>
        <KindBadges cv={cv} />
      </h2>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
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

interface CvPreviewProps {
  /** The CV as the list has it, so its Base badge follows Mark As Base without reloading the document. */
  summary: CvSummary
  active: boolean
  running: boolean
  onSaved: (id: number) => void
  onDirtyChange: (dirty: boolean) => void
  onBaseChange: (marked: CvId | null) => void
  onPolish: (id: CvId) => void
}

/** Mark As Base, or Clear Base on the Base CV; marking the Current Profile saves it first, so `onChange` gets the CV marked. */
function BaseButton({ cv, onChange }: { cv: CvSummary; onChange: (marked: CvId | null) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toggle = async () => {
    setBusy(true)
    setError(null)
    try {
      if (cv.is_base) {
        await deleteJSON(BASE_CV_PATH)
        onChange(null)
      } else {
        const { cv: marked } = await putJSON<{ cv: CvSummary }>(BASE_CV_PATH, { id: cv.id })
        onChange(marked.id)
      }
    } catch (failure) {
      setError(errorMessage(failure))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void toggle()}>
        {cv.is_base ? <StarOffIcon data-icon="inline-start" /> : <StarIcon data-icon="inline-start" />}
        {cv.is_base ? 'Clear Base' : 'Mark As Base'}
      </Button>
      {error && <span className="text-sm text-destructive" role="alert">{error}</span>}
    </>
  )
}

function CvPreview({ summary, active, running, onSaved, onDirtyChange, onBaseChange, onPolish }: CvPreviewProps) {
  const { id } = summary
  const draft = useCvDraft(id, onSaved)
  const { cv, error, retry } = useCv(id, { live: id === CURRENT_CV_ID && active && draft.draft === null })
  const [paper, setPaper] = usePaper()
  const dirty = draftDirty(draft.draft, cv?.resume ?? null)

  useConfirmLeave(dirty)
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange])

  if (error) return <LoadError message={error} onRetry={retry} />
  if (!cv) return <Skeleton className="h-[600px] w-full" />

  return (
    <div className="min-w-0 space-y-4">
      <PreviewHeader cv={summary}>
        {draft.draft === null
          ? (
            <div data-tour="cvs-preview-actions" className="flex flex-wrap items-center gap-2">
              <PaperSelect paper={paper} onChange={setPaper} />
              <PrintCvButton resume={cv.resume} paper={paper} />
              {canEditCv(cv.cv) && (
                <>
                  <BaseButton cv={summary} onChange={onBaseChange} />
                  <Button type="button" variant="outline" size="sm" disabled={running} onClick={() => onPolish(id)}>
                    <SparklesIcon data-icon="inline-start" />
                    Polish With Agent
                  </Button>
                  <EditButton onClick={() => draft.edit(cv.resume)} />
                </>
              )}
            </div>
          )
          : <DraftButtons draft={draft} dirty={dirty} />}
      </PreviewHeader>
      {cv.file && (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <FileTextIcon className="size-4 shrink-0" aria-hidden="true" />
          <span className="truncate" title={cv.file.path}>{fileName(cv.file.path)}</span>
        </p>
      )}
      {draft.draft === null
        ? (
          <div className="rounded-lg bg-muted p-4 sm:p-6">
            <CvSheet resume={cv.resume} paper={paper} fit />
          </div>
        )
        : <DraftEditor draft={draft} resume={draft.draft} paper={paper} />}
    </div>
  )
}

/** The CV a comparison shows beside its parent: the one a run just saved, or any tailored CV with the CV it came from. */
function comparedParent(cv: CvSummary, justSaved: SavedCv | null): number | null {
  if (justSaved?.cvId === cv.id) return justSaved.parentId
  return cv.kind === 'tailored' && typeof cv.parent_id === 'number' ? cv.parent_id : null
}

const NO_BASE_HINT = 'No Base CV is marked: your agent tailors from your Current Profile until you mark one.'

function CvsHeader({ hint, children }: { hint: string | null; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">{hint}</p>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  )
}

export function CvsView({ active }: { active: boolean }) {
  const [cvs, setCvs] = useState<CvSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<CvId | null>(null)
  const [dirty, setDirty] = useState(false)
  const [leavingFor, setLeavingFor] = useState<CvId | null>(null)
  const [justSaved, setJustSaved] = useState<SavedCv | null>(null)
  const run = useCvAgentRun()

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

  const show = useCallback((id: CvId) => {
    void refresh().then(() => setSelected(id))
  }, [refresh])
  const onSaved = useCallback((id: number) => {
    setDirty(false)
    show(id)
  }, [show])
  const onBaseChange = useCallback((marked: CvId | null) => {
    void refresh().then(() => { if (marked !== null) setSelected(marked) })
  }, [refresh])
  const runAgent = async (body: Parameters<typeof run.start>[0]) => {
    const saved = await run.start(body)
    if (!saved) return
    setJustSaved(saved)
    show(saved.cvId)
  }
  const select = (id: CvId) => {
    if (id === selected) return
    if (dirty) setLeavingFor(id)
    else setSelected(id)
  }

  const tour = <PageTour page="cvs" active={active} ready={(cvs?.length ?? 0) > 0} />
  if (error && !cvs) return <><LoadError message={error} onRetry={() => void refresh()} />{tour}</>
  if (!cvs) return <><LoadSkeleton />{tour}</>
  if (cvs.length === 0) return <><EmptyState />{tour}</>
  const chosen = cvs.find((cv) => cv.id === selected) ?? null
  const running = run.state.status === 'running'
  const parentId = chosen ? comparedParent(chosen, justSaved) : null
  const hasBase = cvs.some((cv) => cv.is_base)
  return (
    <>
      <div className="space-y-4">
        <CvsHeader hint={hasBase ? null : NO_BASE_HINT}>
          <div data-tour="cvs-tailor">
            <TailorJobPicker disabled={running} onTailor={(postingId) => void runAgent({ mode: 'tailor', posting_id: postingId })} />
          </div>
        </CvsHeader>
        <CvAgentRunStatus state={run.state} onCancel={run.cancel} onDismiss={run.reset} />
        <div className="grid gap-6 @3xl/content:grid-cols-[16rem_1fr]">
          <CvList cvs={cvs} selected={selected} onSelect={select} />
          {chosen && (chosen.kind === 'uploaded'
            ? <UploadedPreview cv={chosen} />
            : typeof chosen.id === 'number' && parentId !== null
              ? (
                <CvComparison
                  key={chosen.id}
                  cvId={chosen.id}
                  parentId={parentId}
                  onDiscard={() => setSelected(parentId)}
                  onSaved={onSaved}
                  onApproved={() => void refresh()}
                />
              )
              : (
                <CvPreview
                  key={chosen.id}
                  summary={chosen}
                  active={active}
                  running={running}
                  onSaved={onSaved}
                  onDirtyChange={setDirty}
                  onBaseChange={onBaseChange}
                  onPolish={(id) => void runAgent({ mode: 'polish', cv_id: id })}
                />
              ))}
        </div>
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
      {tour}
    </>
  )
}
