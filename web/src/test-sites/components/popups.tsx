import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import type { PopupSpec } from '../types'

export function useHasScrolled(enabled: boolean): boolean {
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    if (!enabled || scrolled) return
    const onScroll = () => setScrolled(true)
    window.addEventListener('scroll', onScroll, { passive: true, once: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [enabled, scrolled])
  return scrolled
}

export function PopupQueue({ popups }: { popups: PopupSpec[] }) {
  const [dismissed, setDismissed] = useState<string[]>([])
  const current = popups.find((popup) => !dismissed.includes(popup.id))
  const dismiss = () => { if (current) setDismissed((ids) => [...ids, current.id]) }

  return (
    <Dialog open={current !== undefined} onOpenChange={(open) => { if (!open) dismiss() }}>
      {current && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{current.title}</DialogTitle>
            <DialogDescription>{current.body}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={dismiss}>{current.dismissLabel}</Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}
