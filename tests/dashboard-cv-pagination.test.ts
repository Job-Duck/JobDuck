import { expect, test } from 'bun:test'
import { type PageBlock, cvBlock, paginate, printedPages } from '../web/src/lib/cv-pagination'

const PAGE = 100

/** Blocks stacked with no gap, from their heights; a height prefixed by `keep` keeps that block with the next one. */
function stack(...heights: Array<number | ['keep', number]>): PageBlock[] {
  let top = 0
  return heights.map((entry) => {
    const [keepWithNext, height] = Array.isArray(entry) ? [true, entry[1]] : [false, entry]
    const block = { top, bottom: top + height, keepWithNext }
    top += height
    return block
  })
}

const indexes = (pages: ReturnType<typeof paginate>) => pages.map((page) => page.blocks)

test('a long entry splits between its bullets instead of moving to the next page whole', () => {
  const blocks = stack(30, ['keep', 10], 15, 15, 15, 15, 15, 15, 15, 15, 15)
  const pages = paginate(blocks, PAGE)
  expect(indexes(pages)).toEqual([[0, 1, 2, 3, 4, 5], [6, 7, 8, 9, 10]])
  expect(pages.every((page) => page.span === 1)).toBe(true)
  expect(printedPages(pages)).toBe(2)
})

test('an entry header never ends a page: it moves to the next page with its first bullet', () => {
  const pages = paginate(stack(40, 45, ['keep', 10], 20, 20), PAGE)
  expect(indexes(pages)).toEqual([[0, 1], [2, 3, 4]])
})

test('a section heading stays with its first entry, header and first bullet together', () => {
  const pages = paginate(stack(60, 20, ['keep', 8], ['keep', 10], 20, 20), PAGE)
  expect(indexes(pages)).toEqual([[0, 1], [2, 3, 4, 5]])
})

test('a block taller than a page is placed alone and overflows onto the pages after it', () => {
  const pages = paginate(stack(30, 250, 20), PAGE)
  expect(indexes(pages)).toEqual([[0], [1], [2]])
  expect(pages.map((page) => page.span)).toEqual([1, 3, 1])
  expect(printedPages(pages)).toBe(5)
})

test('a page of keep-with-next blocks only breaks where it overflows', () => {
  expect(indexes(paginate(stack(['keep', 60], ['keep', 60], 10), PAGE))).toEqual([[0], [1, 2]])
})

test('content that fills a page exactly stays on it, and the gaps between blocks count', () => {
  expect(indexes(paginate(stack(50, 50), PAGE))).toEqual([[0, 1]])
  const spaced = [{ top: 0, bottom: 40, keepWithNext: false }, { top: 70, bottom: 110, keepWithNext: false }]
  expect(indexes(paginate(spaced, PAGE))).toEqual([[0], [1]])
})

test('an empty CV still prints one page', () => {
  expect(paginate([], PAGE)).toEqual([])
  expect(printedPages([])).toBe(1)
})

test('cvBlock marks a block, and keep-with-next only when asked', () => {
  expect(cvBlock()).toEqual({ 'data-cv-block': '' })
  expect(cvBlock(true)).toEqual({ 'data-cv-block': '', 'data-cv-keep': 'next' })
})
