import type { Section } from '@/lib/cvs'
import { cvBlock } from '@/lib/cv-pagination'

export function ReferencesSection({ section }: { section: Section }) {
  return (
    <>
      {(section.reference_entries ?? []).map((entry, index) => (
        <p key={index} {...cvBlock()} className="mb-1.5">
          <span className="font-semibold">{entry.name}</span>
          {[entry.title, entry.organization, entry.contact].filter(Boolean).map((part) => ` · ${part}`)}
        </p>
      ))}
    </>
  )
}
