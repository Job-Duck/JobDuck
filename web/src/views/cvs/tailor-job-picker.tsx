import { useEffect, useState } from 'react'
import { SparklesIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { APPLICATIONS_FETCH_LIMIT, applicationsPath, errorMessage, fetchJSON } from '@/lib/api'
import type { ApplicationRow } from '@/lib/types'

interface JobItem {
  value: string
  label: string
}

/** One entry per saved posting, the newest application's title and company first. */
const jobItems = (rows: readonly Pick<ApplicationRow, 'posting_id' | 'title' | 'company'>[]): JobItem[] => {
  const seen = new Set<number>()
  return rows.flatMap((row) => {
    if (seen.has(row.posting_id)) return []
    seen.add(row.posting_id)
    return [{ value: String(row.posting_id), label: `${row.title} at ${row.company}` }]
  })
}

/** Preview Tailored CV on the CVs page: pick a saved job, then run the tailor for its posting. */
export function TailorJobPicker({ disabled, onTailor }: { disabled: boolean; onTailor: (postingId: number) => void }) {
  const [open, setOpen] = useState(false)
  const [jobs, setJobs] = useState<JobItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    fetchJSON<ApplicationRow[]>(applicationsPath({ limit: APPLICATIONS_FETCH_LIMIT })).then(
      (rows) => live && setJobs(jobItems(rows)),
      (failure) => live && setError(errorMessage(failure)),
    )
    return () => {
      live = false
    }
  }, [open])

  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setOpen(true)}>
        <SparklesIcon data-icon="inline-start" />
        Preview Tailored CV
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Preview Tailored CV</DialogTitle>
            <DialogDescription>
              Your agent tailors your Base CV (or your Current Profile when none is marked) for the job, on your own
              subscription. You see it beside the base before anything is submitted.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="tailor-job">Saved Job</Label>
            {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
            {jobs?.length === 0 && <p className="text-sm text-muted-foreground">No saved jobs yet. Save a job first.</p>}
            {jobs && jobs.length > 0 && (
              <Select items={jobs} value={picked} onValueChange={(value) => setPicked(typeof value === 'string' ? value : null)}>
                <SelectTrigger id="tailor-job" className="w-full">
                  <SelectValue placeholder="Pick A Job" />
                </SelectTrigger>
                <SelectContent>
                  {jobs.map((job) => <SelectItem key={job.value} value={job.value}>{job.label}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              type="button"
              disabled={picked === null}
              onClick={() => {
                setOpen(false)
                if (picked !== null) onTailor(Number(picked))
              }}
            >
              Tailor
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
