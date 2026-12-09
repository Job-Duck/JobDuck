import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { PrinterIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { type ResumeJSON, printTitle } from '@/lib/cvs'
import { ResumeDocument } from './resume-document'

export const PRINT_ROOT_CLASS = 'cv-print-root'

interface PrintCvButtonProps {
  resume: ResumeJSON
  size?: 'xs' | 'sm' | 'default'
}

/**
 * Prints only the CV with the browser's own print dialog: the CV is mounted as a direct child of body, and the print
 * stylesheet in index.css hides every other child while it is there. No inline script or style, so the CSP holds.
 */
export function PrintCvButton({ resume, size = 'sm' }: PrintCvButtonProps) {
  const [printing, setPrinting] = useState(false)

  useEffect(() => {
    if (!printing) return
    const title = document.title
    const done = () => setPrinting(false)
    document.title = printTitle(resume)
    window.addEventListener('afterprint', done)
    window.print()
    return () => {
      window.removeEventListener('afterprint', done)
      document.title = title
    }
  }, [printing, resume])

  return (
    <>
      <Button type="button" variant="outline" size={size} disabled={printing} onClick={() => setPrinting(true)}>
        <PrinterIcon data-icon="inline-start" />
        Print / Save PDF
      </Button>
      {printing && createPortal(
        <div className={PRINT_ROOT_CLASS}><ResumeDocument resume={resume} /></div>,
        document.body,
      )}
    </>
  )
}
