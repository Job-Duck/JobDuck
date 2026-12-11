import { FieldControl } from '@/components/fields/field-control'
import { GanCard, GanCardContent, GanCardDescription, GanCardHeader, GanCardTitle } from '@/components/composed/gan-card'
import type { Draft } from '@/lib/forms'
import {
  type AnswerStore, FORM_ANSWERS_FORM_NAME, FORM_ANSWERS_HELP, FORM_ANSWERS_TITLE, type FormAnswer, REQUIRED_BLANK, formAnswers, isBlankRequired,
} from '@/lib/form-answers'
import { cn } from '@/lib/utils'
import { SETTINGS_TWO_COLUMNS } from './layout'

interface StoreDraft {
  draft: Draft
  onChange: (draft: Draft) => void
}

interface FormAnswersCardProps {
  profile: StoreDraft
  permissions: StoreDraft
}

const SUBSECTIONS: readonly { store: AnswerStore; title: string }[] = [
  { store: 'profile', title: 'From Your Profile' },
  { store: 'permissions', title: 'From Your Settings' },
]

function AnswerControl({ answer, store }: { answer: FormAnswer; store: StoreDraft }) {
  const blank = isBlankRequired(answer, store.draft)
  return (
    <div className={cn('min-w-0 space-y-1', answer.field.wide && 'col-span-full')}>
      <FieldControl
        formName={FORM_ANSWERS_FORM_NAME}
        field={answer.field}
        value={answer.read(store.draft)}
        onChange={(value) => store.onChange(answer.write(store.draft, value))}
      />
      {blank && <p className="text-xs font-medium text-destructive">{REQUIRED_BLANK}</p>}
    </div>
  )
}

/** Every answer the apply agent fills into forms, from the profile and from `permissions.toml`, each editable in place. */
export function FormAnswersCard({ profile, permissions }: FormAnswersCardProps) {
  const answers = formAnswers(profile.draft, permissions.draft)
  const stores: Record<AnswerStore, StoreDraft> = { profile, permissions }
  return (
    <GanCard variant="static">
      <GanCardHeader>
        <GanCardTitle><h2>{FORM_ANSWERS_TITLE}</h2></GanCardTitle>
        <GanCardDescription>{FORM_ANSWERS_HELP}</GanCardDescription>
      </GanCardHeader>
      <GanCardContent className="@container space-y-6">
        {SUBSECTIONS.map(({ store, title }) => (
          <section key={store} className="space-y-3">
            <h3 className="text-sm font-medium">{title}</h3>
            <div className={cn('grid gap-4', SETTINGS_TWO_COLUMNS)}>
              {answers.filter((answer) => answer.store === store).map((answer) => (
                <AnswerControl key={answer.field.key} answer={answer} store={stores[store]} />
              ))}
            </div>
          </section>
        ))}
      </GanCardContent>
    </GanCard>
  )
}
