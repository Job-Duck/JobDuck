import type { Section } from '@/lib/cvs'

export function ReferencesSection({ section }: { section: Section }) {
  return (
    <>
      {(section.reference_entries ?? []).map((entry, index) => (
        <p key={index} className="mb-1.5 break-inside-avoid">
          <span className="font-semibold">{entry.name}</span>
          {[entry.title, entry.organization, entry.contact].filter(Boolean).map((part) => ` · ${part}`)}
        </p>
      ))}
    </>
  )
}
