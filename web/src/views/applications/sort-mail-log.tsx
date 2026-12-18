import { useEffect, useState } from 'react'
import { AlertCircleIcon, HistoryIcon, Loader2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { errorMessage } from '@/lib/api'
import {
  MAIL_SORT_LOG_COLUMNS, MAIL_SORT_LOG_DESCRIPTION, MAIL_SORT_LOG_EMPTY, MAIL_SORT_LOG_EMPTY_HINT, MAIL_SORT_LOG_TITLE, type MailSortLogEntry,
  type MailSortView, fetchMailSortLog, mailSortLogKey, sortLogCounts, sortLogDetail, sortResultLabel, sortSourceLabel, sortStartedLabel, sortWindowLabel,
} from '@/lib/mail-sort'

const NUMERIC_COLUMNS = new Set<string>(['Applications', 'Rejections', 'Kept', 'Untouched'])

function LogRow({ entry }: { entry: MailSortLogEntry }) {
  const counts = sortLogCounts(entry)
  const detail = sortLogDetail(entry)
  const failed = entry.finished_at !== null && entry.outcome !== 'sorted'
  const count = (value: number | undefined) => <TableCell className="text-right tabular-nums">{value ?? '—'}</TableCell>
  return (
    <TableRow>
      <TableCell className="whitespace-nowrap">{sortStartedLabel(entry)}</TableCell>
      <TableCell>{sortSourceLabel(entry)}</TableCell>
      <TableCell className={failed ? 'text-destructive' : undefined}>
        <span className="inline-flex items-center gap-1.5">
          {entry.finished_at === null && <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
          {sortResultLabel(entry)}
        </span>
      </TableCell>
      <TableCell className="whitespace-nowrap">{sortWindowLabel(entry)}</TableCell>
      {count(counts?.applications)}
      {count(counts?.rejections)}
      {count(counts?.kept)}
      {count(counts?.untouched)}
      <TableCell className="min-w-48 whitespace-normal text-muted-foreground">{detail ?? ''}</TableCell>
    </TableRow>
  )
}

/** Opens the Sort Mail Log; while open it reloads whenever a sort starts or finishes. */
export function SortMailLogButton({ view }: { view: MailSortView | null }) {
  const [open, setOpen] = useState(false)
  const [sorts, setSorts] = useState<MailSortLogEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const key = mailSortLogKey(view)

  useEffect(() => {
    if (!open) return
    let current = true
    fetchMailSortLog().then(
      (entries) => {
        if (!current) return
        setSorts(entries)
        setError(null)
      },
      (failure: unknown) => { if (current) setError(errorMessage(failure)) },
    )
    return () => { current = false }
  }, [open, key])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger render={<Button type="button" variant="outline" size="icon-sm" aria-label={MAIL_SORT_LOG_TITLE} onClick={() => setOpen(true)} />}>
          <HistoryIcon aria-hidden="true" />
        </TooltipTrigger>
        <TooltipContent side="bottom">{MAIL_SORT_LOG_TITLE}</TooltipContent>
      </Tooltip>
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{MAIL_SORT_LOG_TITLE}</DialogTitle>
          <DialogDescription>{MAIL_SORT_LOG_DESCRIPTION}</DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="flex items-start gap-2 text-destructive">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
        {sorts === null && !error && <p className="text-muted-foreground">Loading…</p>}
        {sorts !== null && sorts.length === 0 && (
          <div className="flex flex-col items-center gap-1 rounded-lg border border-dashed border-border px-4 py-8 text-center">
            <HistoryIcon className="size-5 text-muted-foreground" aria-hidden="true" />
            <p className="font-medium">{MAIL_SORT_LOG_EMPTY}</p>
            <p className="text-muted-foreground">{MAIL_SORT_LOG_EMPTY_HINT}</p>
          </div>
        )}
        {sorts !== null && sorts.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                {MAIL_SORT_LOG_COLUMNS.map((column) => (
                  <TableHead key={column} className={NUMERIC_COLUMNS.has(column) ? 'text-right' : undefined}>{column}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorts.map((entry) => <LogRow key={entry.id} entry={entry} />)}
            </TableBody>
          </Table>
        )}
      </DialogContent>
    </Dialog>
  )
}
