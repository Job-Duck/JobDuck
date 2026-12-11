import { FieldControl } from '@/components/fields/field-control'
import { GanCard, GanCardContent, GanCardDescription, GanCardHeader, GanCardTitle } from '@/components/composed/gan-card'
import type { Draft, SettingsGroup } from '@/lib/forms'
import { type AnswerStore, type FormAnswer, REQUIRED_BLANK, formAnswers, isBlankRequired } from '@/lib/form-answers'
import { cn } from '@/lib/utils'
import { SETTINGS_TWO_COLUMNS } from './layout'

interface StoreDraft {
  draft: Draft
  onChange: (draft: Draft) => void
}

interface FormAnswersCardProps {
  formName: string
  group: SettingsGroup
  profile: StoreDraft
  settings: StoreDraft
}

const SUBSECTIONS: readonly { store: AnswerStore; title: string }[] = [
  { store: 'profile', title: 'From Your Profile' },
  { store: 'settings', title: 'From Your Settings' },
]

function AnswerControl({ formName, answer, store }: { formName: string; answer: FormAnswer; store: StoreDraft }) {
  const blank = isBlankRequired(answer, store.draft)
  return (
    <div className={cn('min-w-0 space-y-1', answer.field.wide && 'col-span-full')}>
      <FieldControl
        formName={formName}
        field={answer.field}
        value={answer.read(store.draft)}
        onChange={(value) => store.onChange(answer.write(store.draft, value))}
      />
      {blank && <p className="text-xs font-medium text-destructive">{REQUIRED_BLANK}</p>}
    </div>
  )
}

/** Every answer the apply agent fills into forms, from the profile and from `settings.toml`, each editable in place. */
export function FormAnswersCard({ formName, group, profile, settings }: FormAnswersCardProps) {
  const answers = formAnswers(profile.draft, settings.draft)
  const stores: Record<AnswerStore, StoreDraft> = { profile, settings }
  return (
    <GanCard variant="static">
      <GanCardHeader>
        <GanCardTitle><h2>{group.title}</h2></GanCardTitle>
        {group.help && <GanCardDescription>{group.help}</GanCardDescription>}
      </GanCardHeader>
      <GanCardContent className="@container space-y-6">
        {SUBSECTIONS.map(({ store, title }) => (
          <section key={store} className="space-y-3">
            <h3 className="text-sm font-medium">{title}</h3>
            <div className={cn('grid gap-4', SETTINGS_TWO_COLUMNS)}>
              {answers.filter((answer) => answer.store === store).map((answer) => (
                <AnswerControl key={answer.field.key} formName={`${formName}-answers`} answer={answer} store={stores[store]} />
              ))}
            </div>
          </section>
        ))}
      </GanCardContent>
    </GanCard>
  )
}
