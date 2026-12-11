import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GUIDE_SKILLS } from '../web/src/lib/getting-started'
import {
  type TourStorage,
  hasSeenTour,
  markTourSeen,
  nextPresentStep,
  pageTourStorageKey,
  resetTour,
  shouldStartTour,
  tourProgress,
} from '../web/src/lib/page-tour'
import { GETTING_STARTED_LINK, PAGE_GUIDE_ANCHOR, PAGE_TOURS, TOUR_PAGES, agentPhrase } from '../web/src/lib/page-tours'

const web = join(import.meta.dir, '..', 'web', 'src')

const isTitleCase = (text: string) => text.split(/\s+/).every((word) => /^[A-Z]/.test(word))

const fakeStorage = (): TourStorage & { items: Map<string, string> } => {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  }
}

const brokenStorage: TourStorage = {
  getItem: () => { throw new Error('denied') },
  setItem: () => { throw new Error('denied') },
  removeItem: () => { throw new Error('denied') },
}

const viewSource = (page: string) => {
  const folder = join(web, 'views', page)
  return readdirSync(folder).filter((file) => /\.tsx?$/.test(file)).map((file) => readFileSync(join(folder, file), 'utf8')).join('\n')
}

test('the storage key names the page and the tour version, with no user id', () => {
  expect(pageTourStorageKey('jobs', 1)).toBe('jobduck:tour:jobs:1')
  expect(pageTourStorageKey('jobs', 2)).not.toBe(pageTourStorageKey('jobs', 1))
  expect(pageTourStorageKey('cvs', 1)).not.toBe(pageTourStorageKey('jobs', 1))
})

test('a tour is unseen until marked, and seen again after a reset only once marked again', () => {
  const storage = fakeStorage()
  const key = pageTourStorageKey('jobs', 1)
  expect(hasSeenTour(storage, key)).toBe(false)
  markTourSeen(storage, key)
  expect(hasSeenTour(storage, key)).toBe(true)
  expect(hasSeenTour(storage, pageTourStorageKey('jobs', 2))).toBe(false)
  resetTour(storage, key)
  expect(hasSeenTour(storage, key)).toBe(false)
})

test('missing or failing storage counts as seen and never throws', () => {
  const key = pageTourStorageKey('jobs', 1)
  expect(hasSeenTour(null, key)).toBe(true)
  expect(hasSeenTour(brokenStorage, key)).toBe(true)
  expect(() => markTourSeen(brokenStorage, key)).not.toThrow()
  expect(() => resetTour(brokenStorage, key)).not.toThrow()
  expect(() => markTourSeen(null, key)).not.toThrow()
})

test('a tour starts only on the active page, once its content is loaded, when not seen', () => {
  expect(shouldStartTour({ active: true, ready: true, seen: false })).toBe(true)
  expect(shouldStartTour({ active: false, ready: true, seen: false })).toBe(false)
  expect(shouldStartTour({ active: true, ready: false, seen: false })).toBe(false)
  expect(shouldStartTour({ active: true, ready: true, seen: true })).toBe(false)
})

test('nextPresentStep skips steps whose anchor is absent and returns null past the end', () => {
  const steps = ['a', 'b', 'c', 'd']
  const present = (step: string) => step !== 'b'
  expect(nextPresentStep(steps, 0, present)).toBe(0)
  expect(nextPresentStep(steps, 1, present)).toBe(2)
  expect(nextPresentStep(steps, -3, present)).toBe(0)
  expect(nextPresentStep(steps, 4, present)).toBeNull()
  expect(nextPresentStep(steps, 0, () => false)).toBeNull()
  expect(nextPresentStep([], 0, () => true)).toBeNull()
})

test('tourProgress counts only the present steps for Tip n of m', () => {
  const steps = ['a', 'b', 'c', 'd']
  const present = (step: string) => step !== 'b'
  expect(tourProgress(steps, 0, present)).toEqual({ position: 1, total: 3 })
  expect(tourProgress(steps, 2, present)).toEqual({ position: 2, total: 3 })
  expect(tourProgress(steps, 3, present)).toEqual({ position: 3, total: 3 })
})

test('every dashboard page has a tour of 3 to 6 steps with unique anchors and Title Case titles', () => {
  expect([...TOUR_PAGES].sort()).toEqual(['applications', 'cvs', 'facts', 'jobs', 'network', 'profile', 'settings', 'skills'])
  expect(Object.keys(PAGE_TOURS).sort()).toEqual([...TOUR_PAGES].sort())
  for (const page of TOUR_PAGES) {
    const { version, steps } = PAGE_TOURS[page]
    expect(Number.isInteger(version) && version >= 1).toBe(true)
    expect(steps.length).toBeGreaterThanOrEqual(3)
    expect(steps.length).toBeLessThanOrEqual(6)
    expect(new Set(steps.map((step) => step.anchor)).size).toBe(steps.length)
    for (const step of steps) {
      expect(isTitleCase(step.title)).toBe(true)
      expect(step.body.trim().length).toBeGreaterThan(0)
    }
  }
})

test('the last step of every tour points to the Page Guide button', () => {
  for (const page of TOUR_PAGES) expect(PAGE_TOURS[page].steps.at(-1)?.anchor).toBe(PAGE_GUIDE_ANCHOR)
})

test('the last step links to the Getting Started guide', () => {
  expect(GETTING_STARTED_LINK).toBe('Open The Getting Started Guide')
  expect(isTitleCase(GETTING_STARTED_LINK)).toBe(true)
  const card = readFileSync(join(web, 'components', 'page-tour.tsx'), 'utf8')
  expect(card).toContain('{GETTING_STARTED_LINK}')
  expect(card).toContain('step.anchor === PAGE_GUIDE_ANCHOR')
})

test('every anchor is a data-tour attribute in its page view, and the help button in the app shell is the Page Guide anchor', () => {
  const appShell = readFileSync(join(web, 'components', 'layout', 'app-shell.tsx'), 'utf8')
  expect(appShell).toContain('data-tour={PAGE_GUIDE_ANCHOR}')
  expect(appShell).toContain('onClick={openPageGuide}')
  expect(appShell).not.toContain('PageGuideButton')
  const settingsButton = readFileSync(join(web, 'components', 'settings', 'page-settings-button.tsx'), 'utf8')
  expect(settingsButton).toContain('data-tour={`${tab}-settings`}')
  const anchored = (source: string, anchor: string) =>
    source.includes(`data-tour="${anchor}"`)
    || source.includes(`'${anchor}'`)
    || (anchor.endsWith('-settings') && source.includes(`<PageSettingsButton tab="${anchor.slice(0, -'-settings'.length)}"`))
  for (const page of TOUR_PAGES) {
    const source = viewSource(page)
    expect(source).toContain(`<PageTour page="${page}"`)
    for (const { anchor } of PAGE_TOURS[page].steps) {
      if (anchor === PAGE_GUIDE_ANCHOR) continue
      expect({ page, anchor, found: anchored(source, anchor) }).toEqual({ page, anchor, found: true })
    }
  }
})

test('agent phrases quote the Getting Started prompts and refuse an unknown skill', () => {
  expect(agentPhrase('find')).toBe(`"${GUIDE_SKILLS.find((entry) => entry.skill === 'find')!.prompts[0]}"`)
  expect(() => agentPhrase('no-such-skill')).toThrow('no-such-skill')
  expect(() => agentPhrase('find', 99)).toThrow()
  const prompts = GUIDE_SKILLS.flatMap((entry) => entry.prompts)
  const quoted = TOUR_PAGES.flatMap((page) => PAGE_TOURS[page].steps).flatMap((step) => [...step.body.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? ''))
  expect(quoted.length).toBeGreaterThan(0)
  for (const phrase of quoted) expect(prompts).toContain(phrase)
})
