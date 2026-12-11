export interface TourStep {
  anchor: string
  title: string
  body: string
}

export interface PageTourDefinition {
  version: number
  steps: readonly TourStep[]
}

export interface TourStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export const pageTourStorageKey = (page: string, version: number): string => `jobduck:tour:${page}:${version}`

export function getTourStorage(): TourStorage | null {
  try {
    return (globalThis as { localStorage?: TourStorage }).localStorage ?? null
  } catch {
    return null
  }
}

/** A storage that cannot be read counts as seen, so a broken localStorage never shows the tour on every visit. */
export function hasSeenTour(storage: TourStorage | null, key: string): boolean {
  if (storage === null) return true
  try {
    return storage.getItem(key) !== null
  } catch {
    return true
  }
}

export function markTourSeen(storage: TourStorage | null, key: string): void {
  if (storage === null) return
  try {
    storage.setItem(key, new Date().toISOString())
  } catch {
    return
  }
}

export function resetTour(storage: TourStorage | null, key: string): void {
  if (storage === null) return
  try {
    storage.removeItem(key)
  } catch {
    return
  }
}

export const shouldStartTour = ({ active, ready, seen }: { active: boolean; ready: boolean; seen: boolean }): boolean =>
  active && ready && !seen

export function nextPresentStep<T>(steps: readonly T[], startIndex: number, isPresent: (step: T) => boolean): number | null {
  for (let i = Math.max(0, startIndex); i < steps.length; i++) {
    if (isPresent(steps[i]!)) return i
  }
  return null
}

/** Where a step stands among the steps whose anchor is on the page: "Tip position of total". */
export function tourProgress<T>(steps: readonly T[], index: number, isPresent: (step: T) => boolean): { position: number; total: number } {
  const present = steps.flatMap((step, i) => (isPresent(step) ? [i] : []))
  return { position: present.indexOf(index) + 1, total: present.length }
}
