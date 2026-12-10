import type { Section } from '@/lib/cvs'
import { cvBlock } from '@/lib/cv-pagination'

export function TextSection({ section }: { section: Section }) {
  const content = section.content?.trim() ?? ''
  if (!content) return null
  return <p {...cvBlock()} className="mb-1.5 whitespace-pre-wrap">{content}</p>
}
