import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { StepBody } from '../api'
import { FormAlert } from '../components/stop-page'
import type { FieldErrors, FieldValue, StepSpec } from '../types'
import { FieldInput } from './field-input'
import { type StepFiles, type StepValues, formStepBody, initialValues } from './step-values'

interface FormStepProps {
  step: StepSpec
  saved: StepValues
  errors: FieldErrors
  formError?: string
  busy: boolean
  onSubmit: (body: StepBody) => void
}

export function FormStep({ step, saved, errors, formError, busy, onSubmit }: FormStepProps) {
  const [values, setValues] = useState(() => initialValues(step, saved))
  const [files, setFiles] = useState<StepFiles>({})

  const setValue = (id: string, value: FieldValue) => setValues((current) => ({ ...current, [id]: value }))
  const setFile = (id: string, file: File | undefined) => {
    setFiles((current) => {
      const next = { ...current }
      if (file) next[id] = file
      else delete next[id]
      return next
    })
    setValue(id, file?.name ?? saved[id] ?? '')
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit(formStepBody(step, values, files))
  }

  return (
    <form className="space-y-4" onSubmit={submit} aria-label={step.title} noValidate>
      {(step.fields ?? []).map((field) => (
        <FieldInput
          key={field.id}
          field={field}
          value={values[field.id]}
          error={errors[field.id]}
          onChange={(value) => setValue(field.id, value)}
          onFile={(file) => setFile(field.id, file)}
        />
      ))}
      <FormAlert message={formError} />
      <Button type="submit" disabled={busy}>Continue</Button>
    </form>
  )
}
