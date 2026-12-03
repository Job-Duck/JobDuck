import { FieldControl } from '@/components/fields/field-control'
import { fieldOf } from '@/lib/forms'
import type { Permissions, ProfileFields } from '@/lib/types'
import { cn } from '@/lib/utils'
import { basicsFields, basicsValue, withBasic } from '@/lib/wizard-basics'
import { StepActions, StepIntro, stepMotion } from '@/views/welcome/step-parts'

export interface WizardStores {
  profile: ProfileFields
  permissions: Permissions
}

interface BasicsStepProps {
  initial: WizardStores
  stores: WizardStores
  onChange: (stores: WizardStores) => void
  onSkip: () => void
  onContinue: () => Promise<void>
}

const FORM_NAME = 'wizard'

export function BasicsStep({ initial, stores, onChange, onSkip, onContinue }: BasicsStepProps) {
  const fields = basicsFields(initial, stores)
  return (
    <div className={cn('flex flex-col gap-8', stepMotion)}>
      {fields.length === 0 ? (
        <StepIntro className="space-y-2" title="Nothing Else Needed">
          Job Duck already has every answer the modules you turned on need.
        </StepIntro>
      ) : (
        <StepIntro className="space-y-2" title="Application Basics">
          The modules you turned on need these answers, and forms often ask the rest. Skip any you'd rather add later in Profile.
        </StepIntro>
      )}
      {fields.length > 0 && (
        <div className="w-full space-y-5">
          {fields.map((spec) => {
            const field = fieldOf(spec)
            return (
              <FieldControl
                key={spec.key}
                formName={FORM_NAME}
                field={field}
                value={basicsValue(stores, spec)}
                onChange={(value) => onChange(withBasic(stores, spec, value))}
              />
            )
          })}
        </div>
      )}
      <StepActions onSkip={fields.length > 0 ? onSkip : undefined} onContinue={onContinue} />
    </div>
  )
}
