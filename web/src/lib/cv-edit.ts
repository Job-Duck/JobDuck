import type { BulletSource, Entry, ResumeJSON, Section } from '../../../src/engine/cv/resume'
import { sectionTitle } from './cvs'

export type ContactField = keyof ResumeJSON['header']['contact']

export const CONTACT_FIELDS: readonly { key: ContactField; label: string }[] = [
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'city', label: 'City' },
  { key: 'linkedin', label: 'LinkedIn' },
  { key: 'github', label: 'GitHub' },
  { key: 'website', label: 'Website' },
]

/** A section's heading: the one the user wrote, else the standard title for its type. */
export const sectionHeading = (section: Pick<Section, 'type' | 'label'>) => section.label?.trim() || sectionTitle(section.type)

/** The list with one item moved from one position to another; unchanged when either position is out of range. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items]
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return next
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved as T)
  return next
}

export const replaceAt = <T>(items: readonly T[], index: number, item: T): T[] =>
  items.map((current, position) => (position === index ? item : current))

const sourcesOf = (entry: Entry): BulletSource[] =>
  entry.bullets.map((_, index) => entry.bullet_sources?.[index] ?? { kind: 'user' })

/** A bullet's source once the user changed its text: a fact or profile bullet is marked edited, a user bullet stays the user's. */
export const editedSource = (source: BulletSource): BulletSource => (source.kind === 'user' ? source : { ...source, edited: true })

export function setBullet(entry: Entry, index: number, text: string): Entry {
  if (entry.bullets[index] === text) return entry
  const sources = sourcesOf(entry)
  return {
    ...entry,
    bullets: replaceAt(entry.bullets, index, text),
    bullet_sources: replaceAt(sources, index, editedSource(sources[index] ?? { kind: 'user' })),
  }
}

export const addBullet = (entry: Entry): Entry =>
  ({ ...entry, bullets: [...entry.bullets, ''], bullet_sources: [...sourcesOf(entry), { kind: 'user' }] })

export const removeBullet = (entry: Entry, index: number): Entry => ({
  ...entry,
  bullets: entry.bullets.filter((_, position) => position !== index),
  bullet_sources: sourcesOf(entry).filter((_, position) => position !== index),
})

export const moveBullet = (entry: Entry, from: number, to: number): Entry =>
  ({ ...entry, bullets: moveItem(entry.bullets, from, to), bullet_sources: moveItem(sourcesOf(entry), from, to) })

/** The document to save: blank bullets dropped with their sources, everything else exactly as edited. */
export function cleanDocument(document: ResumeJSON): ResumeJSON {
  return {
    ...document,
    sections: document.sections.map((section) => (section.entries
      ? {
          ...section,
          entries: section.entries.map((entry) => {
            const sources = sourcesOf(entry)
            const kept = entry.bullets.flatMap((bullet, index) => (bullet.trim() === '' ? [] : [index]))
            return { ...entry, bullets: kept.map((index) => entry.bullets[index]!), bullet_sources: kept.map((index) => sources[index]!) }
          }),
        }
      : section)),
  }
}

export const sameDocument = (a: ResumeJSON, b: ResumeJSON) => JSON.stringify(a) === JSON.stringify(b)

/** Where POST saves an edit of a CV, the live Current Profile included. */
export const cvEditsPath = (id: number | string) => `/api/cvs/${id}/edits`

/** An uploaded resume is the user's original file, shown as it is; every other CV can be edited into a new one. */
export const canEditCv = (cv: { kind: string }) => cv.kind !== 'uploaded'
