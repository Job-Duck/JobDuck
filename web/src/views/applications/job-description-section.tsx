import { CopyIcon, ExternalLinkIcon, FileWarningIcon, FolderOpenIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useFlash } from '@/hooks/use-flash'
import { errorMessage, postJSON } from '@/lib/api'
import { jobDescriptionPath, revealJobDescriptionPath } from '@/lib/documents'
import type { ApplicationDocument } from '@/lib/types'

interface JobDescriptionSectionProps {
  applicationId: number
  document: ApplicationDocument
  onMissing: () => void
}

export function JobDescriptionSection({ applicationId, document, onMissing }: JobDescriptionSectionProps) {
  const flash = useFlash()
  const shownPath = document.absolute_path ?? document.path

  const reveal = async () => {
    try {
      await postJSON(revealJobDescriptionPath(applicationId))
    } catch (error) {
      flash(errorMessage(error), true)
      onMissing()
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(shownPath)
      flash('Path copied.')
    } catch (error) {
      flash(`Could not copy the path: ${errorMessage(error)}`, true)
    }
  }

  return (
    <section className="space-y-2" aria-labelledby="f-job-description">
      <h3 id="f-job-description" className="text-sm font-medium">Job Description</h3>
      {document.exists ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => window.open(jobDescriptionPath(applicationId), '_blank', 'noopener,noreferrer')}
          >
            <ExternalLinkIcon data-icon="inline-start" aria-hidden />
            Open PDF
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void reveal()}>
            <FolderOpenIcon data-icon="inline-start" aria-hidden />
            Show in Folder
          </Button>
        </div>
      ) : (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3">
          <FileWarningIcon className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <div className="space-y-0.5">
            <p className="font-medium text-destructive">File Not Found</p>
            <p className="text-xs text-muted-foreground">It was moved or deleted. Job Duck expects it at the path below.</p>
          </div>
        </div>
      )}
      <div className="flex items-center gap-1">
        <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1 text-xs" title={shownPath}>{shownPath}</code>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Copy path" title="Copy path" onClick={() => void copy()}>
          <CopyIcon aria-hidden />
        </Button>
      </div>
    </section>
  )
}
