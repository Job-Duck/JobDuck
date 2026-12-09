import type { Section } from '@/lib/cvs'

export function TextSection({ section }: { section: Section }) {
  const content = section.content?.trim() ?? ''
  if (!content) return null
  return <p className="mb-1.5 whitespace-pre-wrap">{content}</p>
}
