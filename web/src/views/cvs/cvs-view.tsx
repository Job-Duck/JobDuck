import { useCallback, useState } from 'react'
import { FileTextIcon } from 'lucide-react'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import { BulletsUsed } from '@/components/resume/bullets-used'
import { PrintCvButton } from '@/components/resume/print-cv-button'
import { ResumeDocument } from '@/components/resume/resume-document'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { useCv } from '@/hooks/use-cv'
import { useRefreshOnActive } from '@/hooks/use-refresh-on-active'
import { errorMessage, fetchJSON } from '@/lib/api'
import { type CvSummary, cvKindLabel, cvTitle, fileName } from '@/lib/cvs'
import { day } from '@/lib/format'
import { cn } from '@/lib/utils'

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

function CvList({ cvs, selected, onSelect }: { cvs: CvSummary[]; selected: number | null; onSelect: (id: number) => void }) {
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
            <Badge variant="secondary">{cvKindLabel(cv.kind)}</Badge>
          </span>
          <span className="text-xs text-muted-foreground">
            {[day(cv.created_at), cv.file_path ? fileName(cv.file_path) : null].filter(Boolean).join(' · ')}
          </span>
        </button>
      ))}
    </nav>
  )
}

function CvPreview({ id }: { id: number }) {
  const { cv, error, retry } = useCv(id)
  if (error) return <LoadError message={error} onRetry={retry} />
  if (!cv) return <Skeleton className="h-[600px] w-full" />
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-medium">
          {cvTitle(cv.cv)}
          <Badge variant="secondary">{cvKindLabel(cv.cv.kind)}</Badge>
        </h2>
        <PrintCvButton resume={cv.resume} />
      </div>
      <div className="grid gap-6 @5xl/content:grid-cols-[1fr_18rem]">
        <ResumeDocument resume={cv.resume} />
        <aside className="space-y-3">
          {cv.file && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <FileTextIcon className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate" title={cv.file.path}>{fileName(cv.file.path)}</span>
            </p>
          )}
          <BulletsUsed parts={cv.parts} />
        </aside>
      </div>
    </div>
  )
}

export function CvsView({ active }: { active: boolean }) {
  const [cvs, setCvs] = useState<CvSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<number | null>(null)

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
  return (
    <div className="grid gap-6 @3xl/content:grid-cols-[16rem_1fr]">
      <CvList cvs={cvs} selected={selected} onSelect={setSelected} />
      {selected !== null && <CvPreview id={selected} />}
    </div>
  )
}
