import { PaperclipIcon } from 'lucide-react'
import { jobDescriptionOf } from '@/lib/documents'
import type { ApplicationRow } from '@/lib/types'

const LABEL = 'Has a job description PDF'

export function JobDescriptionMark({ row }: { row: ApplicationRow }) {
  if (!jobDescriptionOf(row)) return null
  return (
    <span className="inline-flex shrink-0 text-muted-foreground" title={LABEL}>
      <PaperclipIcon className="size-3.5" aria-hidden />
      <span className="sr-only">{LABEL}</span>
    </span>
  )
}
