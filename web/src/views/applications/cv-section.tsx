import { useState } from 'react'
import { EyeIcon, FileTextIcon, SparklesIcon } from 'lucide-react'
import { LoadError } from '@/components/load-states'
import { CvSheet } from '@/components/resume/cv-sheet'
import { PaperSelect, usePaper } from '@/components/resume/paper-select'
import { PrintCvButton } from '@/components/resume/print-cv-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useCv } from '@/hooks/use-cv'
import { type SavedCv, useCvAgentRun } from '@/hooks/use-cv-agent-run'
import { cvKindLabel, cvTitle, fileName } from '@/lib/cvs'
import { CvAgentRunStatus } from '@/views/cvs/cv-agent-run-status'
import { CvComparison } from '@/views/cvs/cv-comparison'

/** Preview Tailored CV: the agent tailors the Base CV (else the Current Profile) for this posting, shown beside it to approve. */
function TailorPreview({ postingId }: { postingId: number }) {
  const run = useCvAgentRun()
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState<SavedCv | null>(null)
  const start = async () => {
    setShown(null)
    setOpen(true)
    const saved = await run.start({ mode: 'tailor', posting_id: postingId })
    if (saved) setShown(saved)
  }
  const close = () => {
    run.cancel()
    run.reset()
    setOpen(false)
  }
  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={run.state.status === 'running'} onClick={() => void start()}>
        <SparklesIcon data-icon="inline-start" />
        Preview Tailored CV
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!next) close() }}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle>Preview Tailored CV</DialogTitle>
            <DialogDescription>
              Your agent tailors your Base CV (or your Current Profile when none is marked) for this job, on your own
              subscription. Nothing is submitted from here.
            </DialogDescription>
          </DialogHeader>
          <CvAgentRunStatus state={run.state} onCancel={run.cancel} onDismiss={close} />
          {shown && (
            <CvComparison
              key={shown.cvId}
              cvId={shown.cvId}
              parentId={shown.parentId}
              onDiscard={close}
              onSaved={(id) => setShown({ cvId: id, parentId: shown.cvId })}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

export function CvSection({ cvId, postingId }: { cvId: number; postingId: number }) {
  const { cv, error, retry } = useCv(cvId)
  const [viewing, setViewing] = useState(false)
  const [paper, setPaper] = usePaper()

  return (
    <section className="space-y-3" aria-labelledby="f-cv">
      <h3 id="f-cv" className="text-sm font-medium">CV</h3>
      {error && <LoadError message={error} onRetry={retry} />}
      {!cv && !error && <Skeleton className="h-16 w-full" />}
      {cv && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex min-w-0 items-center gap-2">
              <span className="truncate font-medium">{cvTitle(cv.cv)}</span>
              <Badge variant="secondary">{cvKindLabel(cv.cv.kind)}</Badge>
            </p>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setViewing(true)}>
                <EyeIcon data-icon="inline-start" />
                View
              </Button>
              <PrintCvButton resume={cv.resume} paper={paper} />
              <TailorPreview postingId={postingId} />
            </div>
          </div>
          {cv.file && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <FileTextIcon className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate" title={cv.file.path}>{fileName(cv.file.path)}</span>
              {!cv.file.exists && <span>(Missing)</span>}
              {cv.file.exists && !cv.file.unchanged && <span>(Changed Since Upload)</span>}
            </p>
          )}
          <Dialog open={viewing} onOpenChange={setViewing}>
            <DialogContent className="max-h-[90svh] overflow-y-auto bg-muted sm:max-w-4xl">
              <DialogHeader>
                <DialogTitle>{cvTitle(cv.cv)}</DialogTitle>
                <DialogDescription>The CV exactly as it was saved for this application.</DialogDescription>
              </DialogHeader>
              <div className="flex justify-end gap-2">
                <PaperSelect paper={paper} onChange={setPaper} />
                <PrintCvButton resume={cv.resume} paper={paper} />
              </div>
              <CvSheet resume={cv.resume} paper={paper} fit />
            </DialogContent>
          </Dialog>
        </>
      )}
    </section>
  )
}
