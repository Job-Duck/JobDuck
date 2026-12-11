import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircleIcon, ExternalLinkIcon, InfoIcon, Loader2Icon, MailCheckIcon, MailIcon, MailXIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useFlash } from '@/hooks/use-flash'
import { useVisiblePoll } from '@/hooks/use-visible-poll'
import { errorMessage } from '@/lib/api'
import {
  MAIL_ACCOUNT_NOT_SET_TOOLTIP, MAIL_NOT_CONNECTED_LABEL, MAIL_SORT_POLL_MS, MAIL_SORT_TICK_MS, SORTING_MAIL_TOOLTIP, type MailSortView, fetchMailSort, mailSortNotice,
  signInWarningLine, sortMailBlocked, sortMailBusy, sortMailButtonLabel, sortedCountsLine, sortedWhen, sortingStatusLine, startMailSort,
} from '@/lib/mail-sort'

export interface MailSortState {
  view: MailSortView | null
  starting: boolean
  start: () => void
}

/** Loads the mail sort view while the page is active, polls it while a sort runs, and calls onFinished when one ends. */
export function useMailSort(active: boolean, onFinished: () => void): MailSortState {
  const flash = useFlash()
  const [view, setView] = useState<MailSortView | null>(null)
  const [starting, setStarting] = useState(false)
  const wasRunning = useRef(false)

  const load = useCallback(() => {
    fetchMailSort().then(setView, () => undefined)
  }, [])

  useEffect(() => {
    if (active) load()
  }, [active, load])

  useEffect(() => {
    const running = view?.running === true
    if (wasRunning.current && !running) onFinished()
    wasRunning.current = running
  }, [view, onFinished])

  useVisiblePoll(load, active && view?.running === true, MAIL_SORT_POLL_MS)

  const start = useCallback(() => {
    setStarting(true)
    startMailSort()
      .then(setView, (error: unknown) => flash(errorMessage(error), true))
      .finally(() => setStarting(false))
  }, [flash])

  return { view, starting, start }
}

/** The current time, refreshed every tickMs while enabled. */
function useNow(enabled: boolean, tickMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    const timer = setInterval(() => setNow(Date.now()), tickMs)
    return () => clearInterval(timer)
  }, [enabled, tickMs])
  return now
}

export function SortMailButton({ state }: { state: MailSortState }) {
  const busy = sortMailBusy(state.view, state.starting)
  const blocked = sortMailBlocked(state.view, state.starting)
  const now = useNow(busy, MAIL_SORT_TICK_MS)
  const label = sortMailButtonLabel(state.view, state.starting, now)
  const Icon = busy ? Loader2Icon : label === MAIL_NOT_CONNECTED_LABEL ? MailXIcon : MailIcon
  const button = (
    <Button type="button" variant="outline" size="sm" data-tour="applications-sort-mail" disabled={busy || blocked} onClick={state.start}>
      <Icon data-icon="inline-start" className={busy ? 'animate-spin motion-reduce:animate-none' : undefined} aria-hidden />
      <span className="tabular-nums">{label}</span>
    </Button>
  )
  if (!busy && !blocked) return button
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} className="inline-flex rounded-md" />}>{button}</TooltipTrigger>
      <TooltipContent side="bottom">{busy ? SORTING_MAIL_TOOLTIP : MAIL_ACCOUNT_NOT_SET_TOOLTIP}</TooltipContent>
    </Tooltip>
  )
}

export function SortMailStatus({ view }: { view: MailSortView | null }) {
  if (!view) return null
  const notice = mailSortNotice(view)
  const warning = signInWarningLine(view)
  const sorting = view.running && view.startedAt !== null ? sortingStatusLine(view.startedAt) : null
  if (!sorting && !view.lastSorted && !notice && !warning) return null
  return (
    <div className="flex flex-col gap-1.5 text-sm" aria-live="polite">
      {sorting && (
        <p className="flex items-start gap-2 text-muted-foreground">
          <Loader2Icon className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <span>{sorting}</span>
        </p>
      )}
      {!sorting && view.lastSorted && (
        <p className="flex items-start gap-2 text-muted-foreground">
          <MailCheckIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            <span className="text-foreground">{sortedCountsLine(view.lastSorted)}</span>
            {' · '}
            {sortedWhen(view.lastSorted)}
          </span>
        </p>
      )}
      {notice?.kind === 'no_mail_tool' && (
        <div className="flex items-start gap-2">
          <MailXIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="flex flex-col gap-1">
            <p>
              {notice.message}
              {notice.detail && <span className="text-muted-foreground"> ({notice.detail})</span>}
              {notice.guide && (
                <>
                  {' '}
                  <a className="inline-flex items-center gap-1 font-medium text-primary underline-offset-4 hover:underline" href={notice.guide.url} target="_blank" rel="noreferrer">
                    How To Connect
                    <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                  </a>
                </>
              )}
            </p>
            {notice.guide && <p className="text-muted-foreground">{notice.guide.steps}</p>}
          </div>
        </div>
      )}
      {(notice?.kind === 'signed_out' || notice?.kind === 'failed' || notice?.kind === 'wrong_account') && (
        <p role="alert" className="flex items-start gap-2 text-destructive">
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{notice.message}</span>
        </p>
      )}
      {warning && (
        <p className="flex items-start gap-2 text-muted-foreground">
          <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{warning}</span>
        </p>
      )}
    </div>
  )
}
