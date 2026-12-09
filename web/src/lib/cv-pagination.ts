/**
 * A measured block of the CV sheet, in CSS px from the top of the sheet: `top` includes the block's own top margin, so
 * a block that starts a page sits at the page's content top with that margin above it, as it prints after a page break.
 */
export interface PageBlock {
  top: number
  bottom: number
  /** The block never ends a page: a heading, or an entry's header before its first bullet. */
  keepWithNext: boolean
}

export interface CvPage {
  /** Indexes of the blocks on this page, in order. */
  blocks: number[]
  /** Printed pages it fills: 1, or more when a single block taller than a page overflows. */
  span: number
}

const SPAN_ROUNDING_PX = 0.5

const pageHeight = (blocks: PageBlock[], first: number, last: number) => blocks[last]!.bottom - blocks[first]!.top

/** Where the page that starts at `start` and overflows at `overflowing` must end: never just after a keep-with-next block. */
function breakBefore(blocks: PageBlock[], start: number, overflowing: number): number {
  let candidate = overflowing
  while (candidate - 1 > start && blocks[candidate - 1]!.keepWithNext) candidate--
  return blocks[candidate - 1]!.keepWithNext ? overflowing : candidate
}

/**
 * Lays the blocks out on pages of `contentHeight` CSS px: a page breaks only between blocks, never after a
 * keep-with-next block unless the whole page is one keep-with-next chain, and a block taller than a page is placed
 * alone and allowed to overflow.
 */
export function paginate(blocks: PageBlock[], contentHeight: number): CvPage[] {
  const pages: CvPage[] = []
  let start = 0
  while (start < blocks.length) {
    let end = start + 1
    while (end < blocks.length && pageHeight(blocks, start, end) <= contentHeight) end++
    if (end < blocks.length) end = breakBefore(blocks, start, end)
    const height = pageHeight(blocks, start, end - 1)
    pages.push({
      blocks: Array.from({ length: end - start }, (_, offset) => start + offset),
      span: Math.max(1, Math.ceil((height - SPAN_ROUNDING_PX) / contentHeight)),
    })
    start = end
  }
  return pages
}

/** How many printed pages the layout fills; at least one. */
export const printedPages = (pages: CvPage[]) => Math.max(1, pages.reduce((total, page) => total + page.span, 0))

export const CV_BLOCK_ATTRIBUTE = 'data-cv-block'
export const CV_KEEP_ATTRIBUTE = 'data-cv-keep'
export const CV_PAGE_START_ATTRIBUTE = 'data-cv-page-start'
export const CV_PAGE_PUSH_PROPERTY = '--cv-page-push'

/** Marks an element as one unbreakable block of the CV sheet; `keepWithNext` keeps it on the page of the block after it. */
export const cvBlock = (keepWithNext = false) => ({
  [CV_BLOCK_ATTRIBUTE]: '',
  ...(keepWithNext ? { [CV_KEEP_ATTRIBUTE]: 'next' } : {}),
})
