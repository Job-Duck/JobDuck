import { ShieldCheckIcon } from 'lucide-react'
import { FieldControl } from '@/components/fields/field-control'
import { SegmentedToggle } from '@/components/fields/segmented-toggle'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Label } from '@/components/ui/label'
import { fieldId, NOT_ANSWERED, type Field } from '@/lib/forms'
import { regionName } from '@/lib/locations'
import type { Permissions, ProfileFields } from '@/lib/types'
import { cn } from '@/lib/utils'
import {
  answerOf, applicationFormTitle, isVoluntary, SELF_ID_BANNER, withAnswer, type CountryQuestionnaire, type Question,
} from '@/lib/wizard-basics'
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
    </div>
  )
}

function QuestionnaireSection({ questionnaire, showName, stores, onChange }: {
  questionnaire: CountryQuestionnaire
  showName: boolean
  stores: WizardStores
  onChange: (stores: WizardStores) => void
}) {
  const { country, questions } = questionnaire
  const control = (question: Question) => (
    <QuestionControl
      key={question.id}
      field={fieldOfQuestion(country, question)}
      answer={answerOf(stores, question)}
      onAnswer={(value) => onChange(withAnswer(stores, question, value))}
    />
  )
  const voluntary = questions.filter(isVoluntary)
  return (
    <section className="w-full space-y-5">
      {showName && <h2 className="text-lg font-semibold">{regionName(country)}</h2>}
      {questions.filter((question) => !isVoluntary(question)).map(control)}
      {voluntary.length > 0 && (
        <Alert>
          <ShieldCheckIcon aria-hidden="true" />
          <AlertDescription>{SELF_ID_BANNER}</AlertDescription>
        </Alert>
      )}
      {voluntary.map(control)}
    </section>
  )
}

export function BasicsStep({ questionnaires, stores, onChange, onSkip, onContinue }: BasicsStepProps) {
  return (
    <div className={cn('flex flex-col gap-8', stepMotion)}>
      <StepIntro className="space-y-2" title={applicationFormTitle(questionnaires)}>
        Skip any you'd rather add later.
      </StepIntro>
      {questionnaires.map((questionnaire) => (
        <QuestionnaireSection
          key={questionnaire.country}
          questionnaire={questionnaire}
          showName={questionnaires.length > 1}
          stores={stores}
          onChange={onChange}
        />
      ))}
      <StepActions onSkip={onSkip} onContinue={onContinue} />
    </div>
  )
}
