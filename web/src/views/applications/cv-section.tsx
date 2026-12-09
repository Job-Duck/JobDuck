import { useState } from 'react'
import { EyeIcon, FileTextIcon } from 'lucide-react'
import { LoadError } from '@/components/load-states'
import { CvSheet } from '@/components/resume/cv-sheet'
import { PaperSelect, usePaper } from '@/components/resume/paper-select'
import { PrintCvButton } from '@/components/resume/print-cv-button'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useCv } from '@/hooks/use-cv'
import { cvKindLabel, cvTitle, fileName } from '@/lib/cvs'

export function CvSection({ cvId }: { cvId: number }) {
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
