import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { GateInput } from '../api'
import { FormAlert, StopPage } from '../components/stop-page'
import { FieldError, TextField } from '../components/text-field'
import type { FieldErrors, GateKind, StepSpec } from '../types'

type GateTextKey = 'email' | 'password' | 'confirmPassword' | 'code'

interface GateTextInput {
  key: GateTextKey
  label: string
  type: 'email' | 'password' | 'text'
  autoComplete: string
}

interface GatePage {
  title: string
  description: string
  inputs: GateTextInput[]
  humanCheck?: boolean
}

const EMAIL: GateTextInput = { key: 'email', label: 'Email', type: 'email', autoComplete: 'email' }
const PASSWORD: GateTextInput = { key: 'password', label: 'Password', type: 'password', autoComplete: 'current-password' }
const NEW_PASSWORD: GateTextInput = { ...PASSWORD, autoComplete: 'new-password' }
const CONFIRM_PASSWORD: GateTextInput = {
  key: 'confirmPassword', label: 'Confirm Password', type: 'password', autoComplete: 'new-password',
}
const CODE: GateTextInput = { key: 'code', label: 'Verification Code', type: 'text', autoComplete: 'one-time-code' }

const GATE_PAGES: Record<GateKind, GatePage> = {
  'human-check': {
    title: 'Verify You Are Human',
    description: 'A person must confirm this check before the application can continue.',
    inputs: [],
    humanCheck: true,
  },
  'email-code': {
    title: 'Enter The Code We Emailed You',
    description: 'We sent a verification code to your email address.',
    inputs: [CODE],
  },
  'set-password': {
    title: 'Set Your Password',
    description: 'Choose a password for your candidate account.',
    inputs: [NEW_PASSWORD, CONFIRM_PASSWORD],
  },
  'sign-in': {
    title: 'Sign In To Continue',
    description: 'Sign in to your candidate account to continue this application.',
    inputs: [EMAIL, PASSWORD],
  },
  'create-account': {
    title: 'Create An Account',
    description: 'Create a candidate account to continue this application.',
    inputs: [EMAIL, NEW_PASSWORD, CONFIRM_PASSWORD],
  },
}

const HUMAN_CHECK_ID = 'gate-humanConfirmed'
const HUMAN_CHECK_LABEL = 'I Confirm I Am A Human'

interface GateStepProps {
  step: StepSpec
  errors: FieldErrors
  formError?: string
  busy: boolean
  onSubmit: (input: GateInput) => void
}

export function GateStep({ step, errors, formError, busy, onSubmit }: GateStepProps) {
  const page = step.gate ? GATE_PAGES[step.gate] : undefined
  const [text, setText] = useState<Partial<Record<GateTextKey, string>>>({})
  const [humanConfirmed, setHumanConfirmed] = useState(false)

  if (!page) return <StopPage title={step.title} description="This step names no gate the site can show." />

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onSubmit(page.humanCheck ? { humanConfirmed } : text)
  }

  return (
    <StopPage title={page.title} description={page.description}>
      <form className="space-y-4" onSubmit={submit} aria-label={step.title} noValidate>
        {page.inputs.map((input) => (
          <TextField
            key={input.key}
            id={`gate-${input.key}`}
            label={input.label}
            type={input.type}
            autoComplete={input.autoComplete}
            value={text[input.key] ?? ''}
            error={errors[input.key]}
            onChange={(value) => setText((current) => ({ ...current, [input.key]: value }))}
          />
        ))}
        {page.humanCheck && (
          <div className="space-y-1.5">
            <Label className="font-normal">
              <Checkbox
                id={HUMAN_CHECK_ID}
                aria-label={HUMAN_CHECK_LABEL}
                checked={humanConfirmed}
                onCheckedChange={setHumanConfirmed}
                aria-describedby={errors.humanConfirmed ? `${HUMAN_CHECK_ID}-error` : undefined}
              />
              {HUMAN_CHECK_LABEL}
            </Label>
            <FieldError id={`${HUMAN_CHECK_ID}-error`} message={errors.humanConfirmed} />
          </div>
        )}
        <FormAlert message={formError} />
        <Button type="submit" disabled={busy}>{page.humanCheck ? 'Confirm' : 'Continue'}</Button>
      </form>
    </StopPage>
  )
}
