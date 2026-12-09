import type { Section } from '@/lib/cvs'
import { cvBlock } from '@/lib/cv-pagination'

type ListItem = NonNullable<Section['items']>[number]

function itemText(item: ListItem): string {
  if (typeof item === 'string') return item
  if ('language' in item) return [item.language, item.proficiency].filter(Boolean).join(' — ')
  return [item.name, item.issuer, item.date].filter(Boolean).join(' · ')
}

export function ListSection({ section }: { section: Section }) {
  const items = section.items ?? []
  if (items.length === 0) return null
  return (
    <ul className="my-1 list-disc ps-4">
      {items.map((item, index) => <li key={index} {...cvBlock()} className="my-0.5 ps-0.5">{itemText(item)}</li>)}
    </ul>
  )
}
