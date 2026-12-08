import { FieldControl } from '@/components/fields/field-control'
import { SegmentedToggle } from '@/components/fields/segmented-toggle'
import { Label } from '@/components/ui/label'
import { fieldId, NOT_ANSWERED, type Field } from '@/lib/forms'
import { regionName } from '@/lib/locations'
import type { Permissions, ProfileFields } from '@/lib/types'
import { cn } from '@/lib/utils'
import { answerOf, withAnswer, type CountryQuestionnaire, type Question } from '@/lib/wizard-basics'
import { StepActions, StepIntro, stepMotion } from '@/views/welcome/step-parts'

export interface WizardStores {
  profile: ProfileFields
  permissions: Permissions
}

interface BasicsStepProps {
  questionnaires: readonly CountryQuestionnaire[]
  stores: WizardStores
  onChange: (stores: WizardStores) => void
  onSkip: () => void
  onContinue: () => Promise<void>
}

const FORM_NAME = 'wizard'
const MOST_TOGGLE_CHOICES = 2

const fieldOfQuestion = (country: string, question: Question): Field => ({
  key: `${country}.${question.id}`,
  label: question.label,
  type: 'select',
  help: `Source: ${question.source.name}`,
  options: question.choices.map(({ value, label }) => [value, label] as const),
})

function QuestionControl({ field, answer, onAnswer }: { field: Field; answer: string | undefined; onAnswer: (value: string) => void }) {
  const options = field.options ?? []
  if (options.length > MOST_TOGGLE_CHOICES) {
    return <FieldControl formName={FORM_NAME} field={field} value={answer} onChange={(value) => onAnswer(String(value))} />
  }
  const id = fieldId(FORM_NAME, field)
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{field.label}</Label>
      <SegmentedToggle id={id} label={field.label} options={options} value={answer ?? ''} onChange={onAnswer} />
      {answer === undefined && <p className="text-xs text-muted-foreground">{NOT_ANSWERED}</p>}
      <p className="text-sm text-muted-foreground">{field.help}</p>
    </div>
  )
}

export function BasicsStep({ questionnaires, stores, onChange, onSkip, onContinue }: BasicsStepProps) {
  return (
    <div className={cn('flex flex-col gap-8', stepMotion)}>
      <StepIntro className="space-y-2" title="Application Basics">
        Skip any you'd rather add later.
      </StepIntro>
      {questionnaires.map(({ country, questions }) => (
        <section key={country} className="w-full space-y-5">
          <h2 className="text-lg font-semibold">{regionName(country)}</h2>
          {questions.map((question) => (
            <QuestionControl
              key={question.id}
              field={fieldOfQuestion(country, question)}
              answer={answerOf(stores, question)}
              onAnswer={(value) => onChange(withAnswer(stores, question, value))}
            />
          ))}
        </section>
      ))}
      <StepActions onSkip={onSkip} onContinue={onContinue} />
    </div>
  )
}
