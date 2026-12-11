import { createContext, type ReactNode, use, useCallback, useEffect, useMemo, useState } from 'react'
import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import { CompassIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  type TourStep, getTourStorage, hasSeenTour, markTourSeen, nextPresentStep, pageTourStorageKey, shouldStartTour, tourProgress,
} from '@/lib/page-tour'
import { PAGE_GUIDE_ANCHOR, PAGE_GUIDE_LABEL, PAGE_TOURS, type TourPage } from '@/lib/page-tours'

const FULL_PERCENT = 100
const OPEN_MODAL = '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]'

function findAnchor(anchor: string): HTMLElement | null {
  const candidates = document.querySelectorAll<HTMLElement>(`[data-tour="${anchor}"]`)
  for (const element of candidates) {
    const { width, height } = element.getBoundingClientRect()
    if (width > 0 && height > 0) return element
  }
  return null
}

const isAnchorPresent = (step: TourStep) => findAnchor(step.anchor) !== null

const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Runs once no modal dialog is open, so the guide never opens behind the Getting Started dialog or an import prompt. */
function whenNoModal(run: () => void): () => void {
  let frame = 0
  const attempt = () => {
    if (document.querySelector(OPEN_MODAL)) return false
    frame = requestAnimationFrame(run)
    return true
  }
  if (attempt()) return () => cancelAnimationFrame(frame)
  const observer = new MutationObserver(() => {
    if (attempt()) observer.disconnect()
  })
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-modal', 'hidden'] })
  return () => {
    observer.disconnect()
    cancelAnimationFrame(frame)
  }
}

interface PageTourState {
  current: TourPage | null
  replayCount: number
  setCurrent: (update: (current: TourPage | null) => TourPage | null) => void
  replay: () => void
}

const PageTourContext = createContext<PageTourState | null>(null)

export function PageTourProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<TourPage | null>(null)
  const [replayCount, setReplayCount] = useState(0)
  const replay = useCallback(() => setReplayCount((count) => count + 1), [])
  const state = useMemo(() => ({ current, replayCount, setCurrent, replay }), [current, replayCount, replay])
  return <PageTourContext value={state}>{children}</PageTourContext>
}

function usePageTourState(): PageTourState {
  const state = use(PageTourContext)
  if (state === null) throw new Error('PageTour and PageGuideButton must sit inside a PageTourProvider')
  return state
}

/** Replays the guide of the page on screen. */
export function PageGuideButton() {
  const { current, replay } = usePageTourState()
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="ms-auto"
      data-tour={PAGE_GUIDE_ANCHOR}
      disabled={current === null}
      onClick={replay}
    >
      <CompassIcon data-icon="inline-start" aria-hidden="true" />
      <span className="max-sm:sr-only">{PAGE_GUIDE_LABEL}</span>
    </Button>
  )
}

interface PageTourProps {
  page: TourPage
  /** The page is the one on screen. */
  active: boolean
  /** The page shows its loaded content, not a skeleton or an empty state. */
  ready: boolean
}

/** A page's step-by-step guide: shown once per page and tour version on its first loaded visit, and again from the Page Guide button. */
export function PageTour({ page, active, ready }: PageTourProps) {
  const { version, steps } = PAGE_TOURS[page]
  const storageKey = pageTourStorageKey(page, version)
  const { replayCount, setCurrent } = usePageTourState()
  const [stepIndex, setStepIndex] = useState<number | null>(null)
  const [handledReplay, setHandledReplay] = useState(replayCount)

  useEffect(() => {
    if (!active) return
    setCurrent(() => page)
    return () => setCurrent((current) => (current === page ? null : current))
  }, [active, page, setCurrent])

  if (!active && stepIndex !== null) setStepIndex(null)

  const replaying = active && replayCount !== handledReplay
  const autoStart = shouldStartTour({ active, ready, seen: hasSeenTour(getTourStorage(), storageKey) })
  const wantsStart = replaying || (stepIndex === null && autoStart)

  useEffect(() => {
    if (!wantsStart) return
    return whenNoModal(() => {
      setHandledReplay(replayCount)
      setStepIndex(nextPresentStep(steps, 0, isAnchorPresent))
    })
  }, [wantsStart, replayCount, steps])

  if (!active && replayCount !== handledReplay) setHandledReplay(replayCount)

  const step = stepIndex === null ? null : steps[stepIndex]

  useEffect(() => {
    if (!step) return
    findAnchor(step.anchor)?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
  }, [step])

  if (stepIndex === null || !step) return null

  const nextIndex = nextPresentStep(steps, stepIndex + 1, isAnchorPresent)
  const { position, total } = tourProgress(steps, stepIndex, isAnchorPresent)

  const finish = () => {
    markTourSeen(getTourStorage(), storageKey)
    setStepIndex(null)
  }
  const next = () => (nextIndex === null ? finish() : setStepIndex(nextIndex))

  return (
    <PopoverPrimitive.Root
      open
      modal={false}
      onOpenChange={(open, details) => {
        if (!open && details.reason === 'escape-key') finish()
      }}
    >
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          anchor={() => findAnchor(step.anchor)}
          side="bottom"
          align="start"
          sideOffset={8}
          className="isolate z-50 transition-[top,left,transform] duration-300 ease-out motion-reduce:transition-none"
        >
          <PopoverPrimitive.Popup
            initialFocus={false}
            finalFocus={false}
            aria-live="polite"
            data-testid="page-tour"
            className="z-50 flex w-80 max-w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col gap-3 overflow-hidden rounded-xl bg-popover p-4 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 outline-hidden duration-200 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-90 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 motion-reduce:animate-none"
          >
            <div
              key={stepIndex}
              className="flex flex-col gap-1.5 duration-300 animate-in fade-in-0 slide-in-from-right-4 motion-reduce:animate-none"
            >
              <PopoverPrimitive.Title className="font-medium">{step.title}</PopoverPrimitive.Title>
              <PopoverPrimitive.Description className="text-muted-foreground">{step.body}</PopoverPrimitive.Description>
            </div>
            <div
              role="progressbar"
              aria-label="Guide progress"
              aria-valuemin={1}
              aria-valuemax={total}
              aria-valuenow={position}
              className="h-1 overflow-hidden rounded-full bg-muted"
            >
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out motion-reduce:transition-none"
                style={{ width: `${(position / total) * FULL_PERCENT}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground tabular-nums">Tip {position} of {total}</span>
              <div className="flex gap-1.5">
                {nextIndex !== null && (
                  <Button size="sm" variant="ghost" onClick={next}>Next</Button>
                )}
                <Button size="sm" onClick={finish}>Got It</Button>
              </div>
            </div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
