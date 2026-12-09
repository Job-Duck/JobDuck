import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { type Paper, type ResumeJSON, PAGE_MARGIN_PX, PAPERS, pageContentHeight } from '@/lib/cvs'
import {
  CV_BLOCK_ATTRIBUTE, CV_KEEP_ATTRIBUTE, CV_PAGE_PUSH_PROPERTY, CV_PAGE_START_ATTRIBUTE, type PageBlock, paginate, printedPages,
} from '@/lib/cv-pagination'
import { cn } from '@/lib/utils'
import { ResumeDocument } from './resume-document'

const EDIT_SETTLE_MS = 400

interface CvSheetProps {
  resume: ResumeJSON
  paper: Paper
  /** Scales the sheet down to the width it is given, without reflowing its text; off for the printed copy. */
  fit?: boolean
  onPages?: (pages: number) => void
  /** Drawn on the sheet in place of the read-only CV, such as the editor; the sheet keeps its size and pages. */
  children?: ReactNode
}

/**
 * Measures the sheet's blocks unpushed, lays them out on pages, and pushes the first block of each page down to that
 * page's content top on screen; in print the same blocks start a page with `break-before: page` (index.css). Returns
 * the number of printed pages.
 */
function layOutPages(sheet: HTMLElement, paper: Paper): number {
  const nodes = Array.from(sheet.querySelectorAll<HTMLElement>(`[${CV_BLOCK_ATTRIBUTE}]`))
  for (const node of nodes) {
    node.removeAttribute(CV_PAGE_START_ATTRIBUTE)
    node.style.removeProperty(CV_PAGE_PUSH_PROPERTY)
  }
  const sheetBox = sheet.getBoundingClientRect()
  const scale = sheet.offsetHeight > 0 && sheetBox.height > 0 ? sheetBox.height / sheet.offsetHeight : 1
  const blocks: PageBlock[] = nodes.map((node) => {
    const box = node.getBoundingClientRect()
    const margin = Number.parseFloat(getComputedStyle(node).marginTop) || 0
    return {
      top: (box.top - sheetBox.top) / scale - margin,
      bottom: (box.bottom - sheetBox.top) / scale,
      keepWithNext: node.getAttribute(CV_KEEP_ATTRIBUTE) === 'next',
    }
  })
  const pages = paginate(blocks, pageContentHeight(paper))
  let printed = 0
  let shift = 0
  for (const [index, page] of pages.entries()) {
    if (index > 0) {
      const first = page.blocks[0]
      const push = Math.max(0, printed * PAPERS[paper].heightPx + PAGE_MARGIN_PX.y - (blocks[first].top + shift))
      nodes[first].setAttribute(CV_PAGE_START_ATTRIBUTE, '')
      nodes[first].style.setProperty(CV_PAGE_PUSH_PROPERTY, `${push}px`)
      shift += push
    }
    printed += page.span
  }
  return printedPages(pages)
}

/**
 * The CV on a white sheet at the paper's real size, its padding the page margins, laid out on pages exactly as it
 * prints: a page breaks only between bullets, entries or paragraphs, never right after a heading or an entry's header,
 * and a guide marks each page's edge. The printed copy is this same sheet, so what the user sees is what prints.
 */
export function CvSheet({ resume, paper, fit = false, onPages, children }: CvSheetProps) {
  const frame = useRef<HTMLDivElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState(1)
  const [scale, setScale] = useState(1)
  const [sheetHeight, setSheetHeight] = useState<number | null>(null)
  const { widthPx, heightPx } = PAPERS[paper]
  const editing = children !== undefined

  useLayoutEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let frameRequest = 0
    const measure = () => {
      if (!live) return
      if (sheet.current) {
        const next = layOutPages(sheet.current, paper)
        setPages(next)
        onPages?.(next)
        setSheetHeight(sheet.current.offsetHeight)
      }
      if (fit && frame.current) setScale(Math.min(1, frame.current.clientWidth / widthPx))
    }
    const schedule = () => {
      if (editing) {
        clearTimeout(timer)
        timer = setTimeout(measure, EDIT_SETTLE_MS)
      } else {
        cancelAnimationFrame(frameRequest)
        frameRequest = requestAnimationFrame(measure)
      }
    }
    if (editing) schedule()
    else measure()
    void document.fonts?.ready.then(measure)
    const observer = new ResizeObserver(schedule)
    for (const node of [frame.current, sheet.current]) if (node) observer.observe(node)
    return () => {
      live = false
      clearTimeout(timer)
      cancelAnimationFrame(frameRequest)
      observer.disconnect()
    }
  }, [resume, paper, fit, widthPx, onPages, editing])

  const page = (
    <div
      ref={sheet}
      data-paper={paper}
      className="cv-sheet relative bg-white text-neutral-900 shadow-md ring-1 ring-black/5 [print-color-adjust:exact] print:shadow-none print:ring-0"
      style={{ width: widthPx, minHeight: pages * heightPx, ...(fit ? { transform: `scale(${scale})`, transformOrigin: 'top left' } : {}) }}
    >
      <div className="cv-sheet-content px-[0.6in] py-[0.5in]">
        {children ?? <ResumeDocument resume={resume} />}
      </div>
      {Array.from({ length: pages - 1 }, (_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 border-t border-dashed border-sky-400/50 print:hidden"
          style={{ top: (index + 1) * heightPx }}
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
