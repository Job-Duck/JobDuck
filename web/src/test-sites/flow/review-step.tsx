import { Button } from '@/components/ui/button'
import { FormAlert } from '../components/stop-page'
import type { FieldValue, FlowSpec, StepSpec } from '../types'
import { displayValue, flowFields } from './step-values'

const DEFAULT_CONFIRM_LABEL = 'Submit Application'

export function ReviewSummary({ flow, values }: { flow: FlowSpec; values: Record<string, FieldValue> }) {
  const fields = flowFields(flow)
  if (fields.length === 0) return <p className="text-sm text-muted-foreground">Your saved profile will be sent.</p>
  return (
    <dl className="divide-y rounded-lg border text-sm">
      {fields.map((field) => (
        <div key={field.id} className="grid gap-1 px-3 py-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-3">
          <dt className="text-muted-foreground">{field.label}</dt>
          <dd className="break-words">
            {field.kind === 'file' && values[field.id] ? `File: ${displayValue(values[field.id])}` : displayValue(values[field.id])}
          </dd>
        </div>
      ))}
    </dl>
  )
}

interface ReviewStepProps {
  step: StepSpec
  flow: FlowSpec
  values: Record<string, FieldValue>
  formError?: string
  busy: boolean
  onConfirm: () => void
}

export function ReviewStep({ step, flow, values, formError, busy, onConfirm }: ReviewStepProps) {
  return (
    <section className="space-y-4" aria-label={step.title}>
      <p className="text-sm text-muted-foreground">Check every answer below. Nothing is sent until you confirm.</p>
      <ReviewSummary flow={flow} values={values} />
      <FormAlert message={formError} />
      <Button type="button" disabled={busy} onClick={onConfirm}>{step.confirm ?? DEFAULT_CONFIRM_LABEL}</Button>
    </section>
  )
}
