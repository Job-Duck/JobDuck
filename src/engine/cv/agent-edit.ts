import { type CvDocument, CvDocumentError } from './document'
import type { BulletSource, Entry, ResumeJSON, Section } from './resume'

const entryKey = (sectionType: string, entry: Entry) => JSON.stringify([
  sectionType, entry.title, entry.subtitle ?? null, entry.organization, entry.organization_context ?? null, entry.dates,
  entry.location ?? null,
])

const describeEntry = (entry: Entry) => [entry.title, entry.organization].filter(Boolean).join(' at ') || 'an untitled entry'

/** What a bullet may stand on: one use of a fact revision, of a profile bullet in its entry, or of the user's own unchanged text. */
function claimOf(source: BulletSource | undefined, entryId: string, text: string): string | undefined {
  if (source === undefined) return undefined
  if (source.kind === 'fact') return `fact#${source.fact_id}#${source.revision}`
  if (source.kind === 'profile') return `profile@${entryId}`
  return `user@${entryId}:${text}`
}

function countClaims(sections: Section[]): Map<string, number> {
  const claims = new Map<string, number>()
  for (const section of sections) {
    for (const entry of section.entries ?? []) {
      const id = entryKey(section.type, entry)
      entry.bullets.forEach((text, index) => {
        const claim = claimOf(entry.bullet_sources?.[index], id, text)
        if (claim !== undefined) claims.set(claim, (claims.get(claim) ?? 0) + 1)
      })
    }
  }
  return claims
}

const CONTACT_LINKS = ['phone', 'city', 'linkedin', 'github', 'website'] as const

const withoutBlanks = (item: unknown) => JSON.stringify(item, (_key, value: unknown) => value ?? undefined)

const NON_ENTRY_LISTS = ['groups', 'items', 'education_entries', 'reference_entries'] as const

function checkNonEntryContent(section: Section, parentSections: Section[]): void {
  const sameType = parentSections.filter((parent) => parent.type === section.type)
  for (const list of NON_ENTRY_LISTS) {
    const allowed = new Set(sameType.flatMap((parent) => (parent[list] ?? []) as unknown[]).map(withoutBlanks))
    for (const item of (section[list] ?? []) as unknown[]) {
      if (!allowed.has(withoutBlanks(item))) {
        throw new CvDocumentError(`an agent may only keep or drop the ${section.category} section's ${list}, never add or change one; `
          + `${JSON.stringify(item)} is not in the CV it edits`)
      }
    }
  }
  for (const field of ['content', 'label'] as const) {
    if (section[field] !== undefined && !sameType.some((parent) => parent[field] === section[field])) {
      throw new CvDocumentError(`an agent may not change the ${section.category} section's ${field}`)
    }
  }
}

/**
 * Checks an agent's edit against the CV it edits: the agent may reorder, drop or reword bullets that stand on a fact or the
 * profile, and reword the summary. Every bullet needs a fact or profile source the parent already uses (or is the user's own
 * bullet, unchanged), no source is used more often than in the parent, and every other header field, entry and section item
 * comes from the parent.
 */
export function checkAgentEdit(parent: ResumeJSON, document: CvDocument): void {
  const headerWithoutSummary = ({ header: { name, title, contact } }: ResumeJSON) => JSON.stringify([
    name, title, contact.email, ...CONTACT_LINKS.map((key) => contact[key] ?? null),
  ])
  if (headerWithoutSummary(document) !== headerWithoutSummary(parent)) {
    throw new CvDocumentError('an agent may reword the summary but not change the name, title or contact details')
  }
  const parentEntries = new Set(parent.sections.flatMap((section) => (section.entries ?? []).map((entry) => entryKey(section.type, entry))))
  const available = countClaims(parent.sections)
  const used = new Map<string, number>()
  for (const section of document.sections) {
    checkNonEntryContent(section, parent.sections)
    for (const entry of section.entries ?? []) {
      const id = entryKey(section.type, entry)
      if (!parentEntries.has(id)) {
        throw new CvDocumentError(`an agent may not add or change an entry: ${describeEntry(entry)} is not in the CV it edits`)
      }
      entry.bullets.forEach((text, index) => {
        const source = entry.bullet_sources?.[index]
        const claim = claimOf(source, id, text)
        if (claim === undefined || source?.kind === 'user' && !available.has(claim)) {
          throw new CvDocumentError(`an agent may not add a bullet without a fact or profile source: "${text}" under ${describeEntry(entry)}`)
        }
        const count = (used.get(claim) ?? 0) + 1
        if (count > (available.get(claim) ?? 0)) {
          throw new CvDocumentError(`an agent may only use the facts and profile bullets of the CV it edits: "${text}" under `
            + `${describeEntry(entry)} adds a claim`)
        }
        used.set(claim, count)
      })
    }
  }
}
