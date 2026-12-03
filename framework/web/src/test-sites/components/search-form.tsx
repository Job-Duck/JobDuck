import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import type { BoardFilter } from '../types'
import { type ChoiceOption, ChoiceSelect } from './choices'
import { TextField } from './text-field'

const DAYS_IN_WEEK = 7
const DAYS_IN_MONTH = 30
const ANY: ChoiceOption = { value: '', label: 'Any' }

type FilterControl =
  | { label: string; kind: 'text' | 'number' }
  | { label: string; kind: 'choice'; options: ChoiceOption[] }

const FILTER_CONTROLS: Record<BoardFilter, FilterControl> = {
  keyword: { label: 'Keyword', kind: 'text' },
  location: { label: 'Location', kind: 'text' },
  remote: {
    label: 'Remote', kind: 'choice',
    options: [ANY, { value: 'true', label: 'Remote Only' }, { value: 'false', label: 'On-Site Only' }],
  },
  employmentType: { label: 'Employment Type', kind: 'text' },
  level: { label: 'Level', kind: 'text' },
  postedWithinDays: {
    label: 'Date Posted', kind: 'choice',
    options: [
      ANY,
      { value: '1', label: 'Past 24 Hours' },
      { value: String(DAYS_IN_WEEK), label: 'Past Week' },
      { value: String(DAYS_IN_MONTH), label: 'Past Month' },
    ],
  },
  salaryMin: { label: 'Minimum Salary', kind: 'number' },
}

export type FilterValues = Partial<Record<BoardFilter, string>>

interface SearchFormProps {
  filters: BoardFilter[]
  initial: FilterValues
  onSearch: (values: FilterValues) => void
}

export function SearchForm({ filters, initial, onSearch }: SearchFormProps) {
  const [values, setValues] = useState(initial)
  const set = (filter: BoardFilter, value: string) => setValues((current) => ({ ...current, [filter]: value }))
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSearch(values)
  }

  return (
    <form role="search" aria-label="Search Jobs" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={submit}>
      {filters.map((filter) => {
        const control = FILTER_CONTROLS[filter]
        const id = `filter-${filter}`
        const value = values[filter] ?? ''
        if (control.kind === 'choice') {
          return (
            <div key={filter} className="space-y-1.5">
              <Label htmlFor={id}>{control.label}</Label>
              <ChoiceSelect id={id} value={value} options={control.options} placeholder={ANY.label} onChange={(next) => set(filter, next)} />
            </div>
          )
        }
        return (
          <TextField
            key={filter} id={id} label={control.label} type={control.kind === 'number' ? 'number' : 'search'}
            value={value} onChange={(next) => set(filter, next)}
          />
        )
      })}
      <div className="flex items-end">
        <Button type="submit">Search</Button>
      </div>
    </form>
  )
}
