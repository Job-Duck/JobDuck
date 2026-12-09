import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PrinterIcon } from 'lucide-react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { fetchJSON } from '@/lib/api'
import { type Paper, type ResumeJSON, pageLimitOf, printTitle } from '@/lib/cvs'
import type { PermissionsView } from '@/lib/types'
import { CvSheet } from './cv-sheet'

export const PRINT_ROOT_CLASS = 'cv-print-root'

interface PrintCvButtonProps {
  resume: ResumeJSON
  paper: Paper
  size?: 'xs' | 'sm' | 'default'
}

type Phase = { step: 'idle' } | { step: 'checking' } | { step: 'over'; pages: number; limit: number } | { step: 'printing' }

const pageWord = (count: number) => (count === 1 ? '1 Page' : `${count} Pages`)

/** `[cv] page_limit`, or null when the settings cannot be read: printing then goes ahead without the check. */
const readPageLimit = () => fetchJSON<PermissionsView>('/api/permissions').then((view) => pageLimitOf(view.permissions), () => null)

/**
 * Prints only the CV sheet with the browser's own print dialog: the sheet is mounted as a direct child of body, and the
 * print stylesheet in index.css hides every other child and sets the page to the sheet's paper with no margin, so the
 * browser adds no header or footer. A CV longer than `[cv] page_limit` pages asks first. No inline script or style
 * element, so the CSP holds.
 */
export function PrintCvButton({ resume, paper, size = 'sm' }: PrintCvButtonProps) {
  const [phase, setPhase] = useState<Phase>({ step: 'idle' })
  const pages = useRef<number | null>(null)
  const onPages = useCallback((count: number) => { pages.current = count }, [])

  useEffect(() => {
    if (phase.step !== 'checking') return
    let current = true
    void readPageLimit().then((limit) => {
      if (!current) return
      const count = pages.current
      setPhase(limit !== null && count !== null && count > limit ? { step: 'over', pages: count, limit } : { step: 'printing' })
    })
    return () => { current = false }
  }, [phase.step])

  useEffect(() => {
    if (phase.step !== 'printing') return
    const title = document.title
    const done = () => setPhase({ step: 'idle' })
    document.title = printTitle(resume)
    window.addEventListener('afterprint', done)
    window.print()
    return () => {
      window.removeEventListener('afterprint', done)
      document.title = title
    }
  }, [phase.step, resume])

  return (
    <>
      <Button type="button" variant="outline" size={size} disabled={phase.step !== 'idle'} onClick={() => setPhase({ step: 'checking' })}>
        <PrinterIcon data-icon="inline-start" />
        Print / Save PDF
      </Button>
      {phase.step !== 'idle' && createPortal(
        <div className={PRINT_ROOT_CLASS} data-paper={paper}><CvSheet resume={resume} paper={paper} onPages={onPages} /></div>,
        document.body,
      )}
      <AlertDialog open={phase.step === 'over'} onOpenChange={(open) => { if (!open) setPhase({ step: 'idle' }) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>This CV Runs {phase.step === 'over' ? pageWord(phase.pages) : ''}</AlertDialogTitle>
            <AlertDialogDescription>
              Your CV Tailoring setting allows {phase.step === 'over' ? pageWord(phase.limit).toLowerCase() : ''}. You can print it
              anyway, or cancel and shorten it first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => setPhase({ step: 'printing' })}>Print Anyway</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
