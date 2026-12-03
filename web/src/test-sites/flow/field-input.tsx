import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ChoiceRadios, ChoiceSelect, optionsOf } from '../components/choices'
import { FieldError } from '../components/text-field'
import type { FieldSpec, FieldValue } from '../types'

interface FieldInputProps {
  field: FieldSpec
  value: FieldValue | undefined
  error?: string
  onChange: (value: FieldValue) => void
  onFile: (file: File | undefined) => void
}

const fieldId = (field: FieldSpec) => `field-${field.id}`
const textOf = (value: FieldValue | undefined) => (typeof value === 'string' ? value : '')

function FieldLabel({ field, id }: { field: FieldSpec; id: string }) {
  return (
    <Label htmlFor={id} id={`${id}-label`}>
      {field.label}
      {field.required && <span aria-hidden="true" className="text-destructive">*</span>}
    </Label>
  )
}

function Control({ field, value, error, onChange, onFile }: FieldInputProps) {
  const id = fieldId(field)
  const errorId = `${id}-error`
  const common = {
    id,
    name: field.id,
    required: field.required,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? errorId : undefined,
  }
  switch (field.kind) {
    case 'textarea':
      return <Textarea {...common} value={textOf(value)} onChange={(event) => onChange(event.target.value)} />
    case 'select':
      return (
        <ChoiceSelect
          id={id} value={textOf(value)} options={optionsOf(field.options ?? [])} onChange={onChange}
          invalid={Boolean(error)} describedBy={common['aria-describedby']}
        />
      )
    case 'radio':
      return (
        <ChoiceRadios
          id={id} labelledBy={`${id}-label`} value={textOf(value)} options={optionsOf(field.options ?? [])}
          onChange={onChange} invalid={Boolean(error)} describedBy={common['aria-describedby']}
        />
      )
    case 'checkbox':
      return (
        <Label className="font-normal">
          <Checkbox {...common} aria-label={field.label} checked={value === true} onCheckedChange={(checked) => onChange(checked)} />
          {field.label}
          {field.required && <span aria-hidden="true" className="text-destructive">*</span>}
        </Label>
      )
    case 'file':
      return (
        <div className="space-y-1">
          <Input
            {...common}
            type="file"
            required={field.required && !textOf(value)}
            accept={field.accept?.join(',')}
            onChange={(event) => onFile(event.target.files?.[0])}
          />
          {textOf(value) && <p className="text-sm text-muted-foreground">On File: {textOf(value)}</p>}
        </div>
      )
    default:
      return <Input {...common} type={field.kind} value={textOf(value)} onChange={(event) => onChange(event.target.value)} />
  }
}

export function FieldInput(props: FieldInputProps) {
  const id = fieldId(props.field)
  return (
    <div className="space-y-1.5">
      {props.field.kind !== 'checkbox' && <FieldLabel field={props.field} id={id} />}
      <Control {...props} />
      <FieldError id={`${id}-error`} message={props.error} />
    </div>
  )
}
