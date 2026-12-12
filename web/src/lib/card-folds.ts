import type { StorageLike } from './board-density'

export const CARD_FOLD_KEYS = {
  upcomingInterviews: 'applications-fold-upcoming-interviews',
  needsYouMail: 'applications-fold-needs-you-mail',
  waitingOnYou: 'applications-fold-waiting-on-you',
  followUps: 'applications-fold-follow-ups',
  schedule: 'applications-fold-schedule',
} as const

export type CardFoldKey = (typeof CARD_FOLD_KEYS)[keyof typeof CARD_FOLD_KEYS]

export const GROUPS_PREVIEW = 5

const OPEN = 'open'
const FOLDED = 'folded'

const browserStorage = (storage?: StorageLike): StorageLike | undefined =>
  storage ?? (globalThis as { localStorage?: StorageLike }).localStorage

export function readCardOpen(key: CardFoldKey, storage?: StorageLike): boolean {
  try {
    return browserStorage(storage)?.getItem(key) === OPEN
  } catch {
    return false
  }
}

export function saveCardOpen(key: CardFoldKey, open: boolean, storage?: StorageLike): void {
  try {
    browserStorage(storage)?.setItem(key, open ? OPEN : FOLDED)
  } catch {
    return
  }
}

export interface VisibleGroups<T> {
  visible: T[]
  more: number
}

export function visibleGroups<T>(groups: readonly T[], showAll: boolean, limit: number = GROUPS_PREVIEW): VisibleGroups<T> {
  const visible = showAll ? [...groups] : groups.slice(0, limit)
  return { visible, more: groups.length - visible.length }
}

export const showMoreGroupsLabel = (more: number) => `Show ${more} More ${more === 1 ? 'Group' : 'Groups'}`

export const pendingFoldTitle = (total: number) =>
  `${total} Pending ${total === 1 ? 'Application Needs' : 'Applications Need'} You`

export const groupCountLabel = (count: number) => `${count} ${count === 1 ? 'Group' : 'Groups'}`

export const followUpCount = (count: number) => `${count} Due`
