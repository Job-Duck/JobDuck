import { useState } from 'react'
import { ApiError, HTTP_BAD_REQUEST, HTTP_CONFLICT, HTTP_GONE, type StepBody, api } from '../api'
import { StopPage } from '../components/stop-page'
import type { ApplicationView, FieldErrors } from '../types'
import { FormStep } from './form-step'
import { GateStep } from './gate-step'
import { AlreadyAppliedPage, ExpiredPage, SubmittedPage } from './outcome-pages'
import { ReviewStep } from './review-step'

type Outcome = 'active' | 'expired' | 'duplicate'

interface FlowRunnerProps {
  siteId: string
  initial: ApplicationView
  onRestart: () => void
}

const STEP_ERROR_KEYS = ['_state', '_step']

function splitErrors(errors: FieldErrors): { fields: FieldErrors; form?: string } {
  const fields = Object.fromEntries(Object.entries(errors).filter(([key]) => !STEP_ERROR_KEYS.includes(key)))
  const form = STEP_ERROR_KEYS.map((key) => errors[key]).filter(Boolean).join('; ')
  return { fields, ...(form ? { form } : {}) }
}

export function FlowRunner({ siteId, initial, onRestart }: FlowRunnerProps) {
  const [view, setView] = useState(initial)
  const [outcome, setOutcome] = useState<Outcome>('active')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const run = async (call: () => Promise<ApplicationView>) => {
    setBusy(true)
    try {
      const next = await call()
      setView(next)
      setErrors({})
      setFormError(undefined)
    } catch (failure) {
      if (!(failure instanceof ApiError)) {
        setFormError(String(failure))
      } else if (failure.status === HTTP_GONE) {
        setOutcome('expired')
      } else if (failure.status === HTTP_CONFLICT) {
        setOutcome('duplicate')
      } else if (failure.status === HTTP_BAD_REQUEST && failure.body.errors) {
        const split = splitErrors(failure.body.errors)
        setErrors(split.fields)
        setFormError(split.form)
      } else {
        setFormError(failure.message)
      }
    } finally {
      setBusy(false)
    }
  }

  const { state, flow, step } = view
  if (outcome === 'expired' || state.status === 'expired') return <ExpiredPage onRestart={onRestart} />
  if (outcome === 'duplicate') return <AlreadyAppliedPage />
  if (state.status === 'submitted') return <SubmittedPage files={view.submission?.files ?? []} />
  if (state.status === 'abandoned' || !step) {
    return <StopPage title="Application Closed" description="This application is no longer open." />
  }

  const submitStep = (body: StepBody) => run(() => api.submitStep(siteId, state.id, step.id, body))
  const stepKey = `${state.id}:${step.id}`
  const stepProps = { step, errors, formError, busy }
  const position = `Step ${state.stepIndex + 1} Of ${flow.steps.length}`

  if (step.kind === 'gate') return <GateStep key={stepKey} {...stepProps} onSubmit={submitStep} />
  return (
    <section className="space-y-4">
      <header className="space-y-1">
        <p className="text-xs text-muted-foreground">{position}</p>
        <h2 className="text-lg font-semibold">{step.title}</h2>
      </header>
      {step.kind === 'review'
        ? <ReviewStep key={stepKey} {...stepProps} flow={flow} values={state.values} onConfirm={() => run(() => api.confirm(siteId, state.id))} />
        : <FormStep key={stepKey} {...stepProps} saved={state.values} onSubmit={submitStep} />}
    </section>
  )
}
