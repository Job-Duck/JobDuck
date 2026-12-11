import { useState } from 'react'
import { PlusIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import type { Column } from '@/lib/forms'
import { joinLines, splitLines } from '@/lib/paths'

export type ListRow = Record<string, string | string[]>
type TextRow = Record<string, string>

interface RowListProps {
  id: string
  initial: ListRow[]
  columns: readonly Column[]
  addLabel: string
  onChange: (rows: ListRow[]) => void
}

const INLINE_COLUMNS_MAX = 2
const LINES_ROWS = 3

export const isFilled = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value.length > 0 : Boolean(value?.trim())

const asText = (row: ListRow): TextRow =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Array.isArray(value) ? joinLines(value) : value]))

const fromText = (row: TextRow, columns: readonly Column[]): ListRow =>
  Object.fromEntries(Object.entries(row).map(([key, value]) => [
    key,
    columns.some((column) => column.name === key && column.lines) ? splitLines(value) : value,
  ]))

function Cell({ column, value, labelled, onChange }: { column: Column; value: string; labelled: boolean; onChange: (next: string) => void }) {
  const props = { 'aria-label': column.label, placeholder: column.placeholder, value }
  const control = column.lines
    ? <Textarea {...props} rows={LINES_ROWS} onChange={(event) => onChange(event.target.value)} />
    : <Input {...props} onChange={(event) => onChange(event.target.value)} />
  if (!labelled) return control
  return (
    <div className={column.lines ? 'space-y-1 col-span-full' : 'space-y-1'}>
      <Label className="text-xs font-normal text-muted-foreground">{column.label}</Label>
      {control}
    </div>
  )
}

export function RowList({ id, initial, columns, addLabel, onChange }: RowListProps) {
  const [rows, setRows] = useState<TextRow[]>(() => initial.map(asText))
  const stacked = columns.length > INLINE_COLUMNS_MAX || columns.some((column) => column.lines)
  const update = (next: TextRow[], write = true) => {
    setRows(next)
    if (write) onChange(next.map((row) => fromText(row, columns)))
  }
  const setCell = (index: number, name: string, value: string) =>
    update(rows.map((row, i) => (i === index ? { ...row, [name]: value } : row)))
  const remove = (index: number) => (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label="Remove row"
      className="self-end @md:self-auto"
      onClick={() => update(rows.filter((_, i) => i !== index))}
    >
      <Trash2Icon />
    </Button>
  )
  return (
    <div id={id} className="@container space-y-2">
      {rows.map((row, index) => stacked ? (
        <div key={index} className="space-y-2 rounded-lg border p-3">
          <div className="grid gap-2 @md:grid-cols-2">
            {columns.map((column) => (
              <Cell key={column.name} column={column} labelled value={row[column.name] ?? ''} onChange={(value) => setCell(index, column.name, value)} />
            ))}
          </div>
          <div className="flex justify-end">{remove(index)}</div>
        </div>
      ) : (
        <div key={index} className="flex flex-col gap-2 @md:flex-row @md:items-center">
          {columns.map((column) => (
            <Cell key={column.name} column={column} labelled={false} value={row[column.name] ?? ''} onChange={(value) => setCell(index, column.name, value)} />
          ))}
          {remove(index)}
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => update([...rows, Object.fromEntries(columns.map((column) => [column.name, '']))], false)}
      >
        <PlusIcon />
        {addLabel}
      </Button>
    </div>
  )
}
