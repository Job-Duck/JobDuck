import type { ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type TextFieldProps = Omit<ComponentProps<'input'>, 'onChange'> & {
  id: string
  label: string
  value: string
  error?: string
  onChange: (value: string) => void
}

export function TextField({ id, label, value, error, onChange, ...props }: TextFieldProps) {
  const errorId = `${id}-error`
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={id}
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => onChange(event.target.value)}
        {...props}
      />
      <FieldError id={errorId} message={error} />
    </div>
  )
}

export function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null
  return <p id={id} className="text-sm text-destructive">{message}</p>
}
