import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export interface FilterItem {
  value: string
  label: string
}

interface FilterSelectProps {
  label: string
  items: FilterItem[]
  value: string
  onChange: (value: string) => void
  id?: string
}

export function FilterSelect({ label, items, value, onChange, id }: FilterSelectProps) {
  return (
    <Select items={items} value={value} onValueChange={(next: string | null) => onChange(next ?? '')}>
      <SelectTrigger id={id} aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value || 'all'} value={item.value}>{item.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
