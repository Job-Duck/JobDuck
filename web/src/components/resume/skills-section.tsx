import type { Section } from '@/lib/cvs'
import { cvBlock } from '@/lib/cv-pagination'

export function SkillsSection({ section }: { section: Section }) {
  return (
    <>
      {(section.groups ?? []).map((group, index) => (
        <p key={index} {...cvBlock()} className="mb-1.5">
          <span className="font-bold">{group.label}</span>
          {': '}
          {group.items}
        </p>
      ))}
    </>
  )
}
