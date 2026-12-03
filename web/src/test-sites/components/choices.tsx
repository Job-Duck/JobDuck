import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export interface ChoiceOption {
  value: string
  label: string
}

interface ChoiceProps {
  id: string
  value: string
  options: ChoiceOption[]
  onChange: (value: string) => void
  invalid?: boolean
  describedBy?: string
}

export const optionsOf = (values: string[]): ChoiceOption[] => values.map((value) => ({ value, label: value }))

export function ChoiceSelect({ id, value, options, onChange, invalid, describedBy, placeholder = 'Choose…' }: ChoiceProps & {
  placeholder?: string
}) {
  return (
    <Select items={options} value={value === '' ? null : value} onValueChange={(next) => onChange(next ?? '')}>
      <SelectTrigger id={id} className="w-full" aria-invalid={invalid || undefined} aria-describedby={describedBy}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

export function ChoiceRadios({ id, value, options, onChange, invalid, describedBy, labelledBy }: ChoiceProps & {
  labelledBy: string
}) {
  return (
    <RadioGroup
      id={id}
      value={value === '' ? null : value}
      onValueChange={(next) => onChange(typeof next === 'string' ? next : '')}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
    >
      {options.map((option) => (
        <Label key={option.value} className="font-normal">
          <RadioGroupItem value={option.value} aria-label={option.label} />
          {option.label}
        </Label>
      ))}
    </RadioGroup>
  )
}
