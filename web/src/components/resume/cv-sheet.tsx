import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { type Paper, type ResumeJSON, PAPERS, pageBreakOffsets, pageCount } from '@/lib/cvs'
import { cn } from '@/lib/utils'
import { ResumeDocument } from './resume-document'

interface CvSheetProps {
  resume: ResumeJSON
  paper: Paper
  /** Scales the sheet down to the width it is given, without reflowing its text; off for the printed copy. */
  fit?: boolean
  onPages?: (pages: number) => void
  /** Drawn on the sheet in place of the read-only CV, such as the editor; the sheet keeps its size and page guides. */
  children?: ReactNode
}

/**
 * The CV on a white sheet at the paper's real size, its padding the page margins, with a faint guide wherever a printed
 * page would end. The printed copy is this same sheet, so what the user sees is what prints.
 */
export function CvSheet({ resume, paper, fit = false, onPages, children }: CvSheetProps) {
  const frame = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState(1)
  const [scale, setScale] = useState(1)
  const [sheetHeight, setSheetHeight] = useState<number | null>(null)
  const { widthPx, heightPx } = PAPERS[paper]

  useLayoutEffect(() => {
    const measure = () => {
      if (content.current) {
        const next = pageCount(content.current.offsetHeight, paper)
        setPages(next)
        onPages?.(next)
      }
      if (sheet.current) setSheetHeight(sheet.current.offsetHeight)
      if (fit && frame.current) setScale(Math.min(1, frame.current.clientWidth / widthPx))
    }
    measure()
    const observer = new ResizeObserver(measure)
    for (const node of [frame.current, sheet.current, content.current]) if (node) observer.observe(node)
    return () => observer.disconnect()
  }, [paper, fit, widthPx, onPages])

  const page = (
    <div
      ref={sheet}
      data-paper={paper}
      className="cv-sheet relative bg-white text-neutral-900 shadow-md ring-1 ring-black/5 [print-color-adjust:exact] print:shadow-none print:ring-0"
      style={{ width: widthPx, minHeight: heightPx, ...(fit ? { transform: `scale(${scale})`, transformOrigin: 'top left' } : {}) }}
    >
      <div ref={content} className="cv-sheet-content px-[0.6in] py-[0.5in]">
        {children ?? <ResumeDocument resume={resume} />}
      </div>
      {pageBreakOffsets(pages, paper).map((offset, index) => (
        <div
          key={offset}
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 border-t border-dashed border-sky-400/50 print:hidden"
          style={{ top: offset }}
        >
          <span className="absolute -top-2 right-2 bg-white px-1 text-[10px] leading-4 text-sky-600/70">Page {index + 2}</span>
        </div>
      ))}
    </div>
  )

  if (!fit) return page
  return (
    <div ref={frame} className={cn('w-full', sheetHeight === null && 'overflow-hidden')}>
      <div className="mx-auto" style={{ width: widthPx * scale, height: sheetHeight === null ? undefined : sheetHeight * scale }}>
        {page}
      </div>
    </div>
  )
}
