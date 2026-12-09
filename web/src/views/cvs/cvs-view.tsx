import { type ReactNode, useCallback, useState } from 'react'
import { ExternalLinkIcon, FileTextIcon } from 'lucide-react'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import { CvSheet } from '@/components/resume/cv-sheet'
import { PaperSelect, usePaper } from '@/components/resume/paper-select'
import { PrintCvButton } from '@/components/resume/print-cv-button'
import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCv } from '@/hooks/use-cv'
import { useRefreshOnActive } from '@/hooks/use-refresh-on-active'
import { errorMessage, fetchJSON } from '@/lib/api'
import { type CvSummary, cvKindLabel, cvTitle, fileName, isPdfFile, uploadedCvUrl } from '@/lib/cvs'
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
            <Badge variant={cv.kind === 'current' ? 'default' : 'secondary'}>{cvKindLabel(cv.kind)}</Badge>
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
        <Badge variant={cv.kind === 'current' ? 'default' : 'secondary'}>{cvKindLabel(cv.kind)}</Badge>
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

function CvPreview({ id }: { id: CvId }) {
  const { cv, error, retry } = useCv(id)
  const [paper, setPaper] = usePaper()
  if (error) return <LoadError message={error} onRetry={retry} />
  if (!cv) return <Skeleton className="h-[600px] w-full" />
  return (
    <div className="min-w-0 space-y-4">
      <PreviewHeader cv={cv.cv}>
        <PaperSelect paper={paper} onChange={setPaper} />
        <PrintCvButton resume={cv.resume} paper={paper} />
      </PreviewHeader>
      {cv.file && (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <FileTextIcon className="size-4 shrink-0" aria-hidden="true" />
          <span className="truncate" title={cv.file.path}>{fileName(cv.file.path)}</span>
        </p>
      )}
      <div className="rounded-lg bg-muted p-4 sm:p-6">
        <CvSheet resume={cv.resume} paper={paper} fit />
      </div>
    </div>
  )
}

export function CvsView({ active }: { active: boolean }) {
  const [cvs, setCvs] = useState<CvSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<CvId | null>(null)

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

  if (error && !cvs) return <LoadError message={error} onRetry={() => void refresh()} />
  if (!cvs) return <LoadSkeleton />
  if (cvs.length === 0) return <EmptyState />
  const chosen = cvs.find((cv) => cv.id === selected) ?? null
  return (
    <div className="grid gap-6 @3xl/content:grid-cols-[16rem_1fr]">
      <CvList cvs={cvs} selected={selected} onSelect={setSelected} />
      {chosen && (chosen.kind === 'uploaded' ? <UploadedPreview cv={chosen} /> : <CvPreview id={chosen.id} />)}
    </div>
  )
}
