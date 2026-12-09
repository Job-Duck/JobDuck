import type { Section } from '@/lib/cvs'

export function SkillsSection({ section }: { section: Section }) {
  return (
    <>
      {(section.groups ?? []).map((group, index) => (
        <p key={index} className="mb-1.5 break-inside-avoid">
          <span className="font-bold">{group.label}</span>
          {': '}
          {group.items}
        </p>
      ))}
    </>
  )
}
