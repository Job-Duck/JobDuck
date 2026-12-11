import type { ReactNode } from 'react'
import { FieldControl } from '@/components/fields/field-control'
import { SegmentedToggle } from '@/components/fields/segmented-toggle'
import { TagInput } from '@/components/fields/tag-input'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { choicesWith, fromYesNo, profileField, visibleFields, YES_NO, yesNoOf, type Group } from '@/lib/forms'
import { cn } from '@/lib/utils'
import {
  AGREEMENT_CHOICES, COMMON_COPY, commonMissing, ELIGIBILITY_KEYS, SPONSORSHIP_KEYS, type CommonAnswers, type ResidenceKey,
} from '@/lib/wizard-common'
import { StepActions, StepIntro, stepMotion } from '@/views/welcome/step-parts'

interface CommonStepProps {
  answers: CommonAnswers
  residence: readonly ResidenceKey[]
  sponsorship: boolean
  onChange: (answers: CommonAnswers) => void
  onSkip: () => void
  onContinue: () => Promise<void>
}

const START_DATE = profileField('start_date')
const NON_COMPETE = profileField('non_compete')
const GOVERNMENT_OFFICIAL = profileField('government_official')
const FORM_NAME = 'wizard'
const ELIGIBILITY: Group = { title: COMMON_COPY.eligibility, fields: ELIGIBILITY_KEYS.map(profileField) }

const labelOf = (key: string) => (key === 'start_date' ? COMMON_COPY.startDate : profileField(key).label)

function Question({ id, label, help, children }: { id?: string; label: string; help?: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      {id ? <Label htmlFor={id}>{label}</Label> : <p className="text-sm leading-none font-medium">{label}</p>}
      {children}
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
    </div>
  )
}

function YesNoQuestion({ label, help, value, onChange }: {
  label: string
  help?: string
  value: boolean | undefined
  onChange: (value: boolean) => void
}) {
  return (
    <Question label={label} help={help}>
      <SegmentedToggle label={label} options={YES_NO} value={yesNoOf(value) ?? ''} onChange={(next) => onChange(fromYesNo(next))} />
    </Question>
  )
}

function StartDateSelect({ value, onChange }: { value?: string; onChange: (value: string) => void }) {
  const options = choicesWith(START_DATE.options ?? [], value)
  return (
    <Select
      items={options.map(([option, label]) => ({ value: option, label }))}
      value={value ?? null}
      onValueChange={(next) => typeof next === 'string' && onChange(next)}
    >
      <SelectTrigger id="wizard-start_date" className="w-full">
        <SelectValue placeholder="Choose One" />
      </SelectTrigger>
      <SelectContent>
        {options.map(([option, label]) => <SelectItem key={option} value={option}>{label}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}

function Eligibility({ answers, onChange }: { answers: CommonAnswers; onChange: (answers: CommonAnswers) => void }) {
  return (
    <section className="space-y-4" aria-label={COMMON_COPY.eligibility}>
      {visibleFields(ELIGIBILITY, { ...answers }).map((field) => (
        <FieldControl
          key={field.key}
          formName={FORM_NAME}
          field={field}
          value={answers[field.key as keyof CommonAnswers]}
          onChange={(value) => onChange({ ...answers, [field.key]: value })}
        />
      ))}
    </section>
  )
}

function Residence({ answers, residence, onChange }: {
  answers: CommonAnswers
  residence: readonly ResidenceKey[]
  onChange: (answers: CommonAnswers) => void
}) {
  if (residence.length === 0) {
    return (
      <Question label={COMMON_COPY.residence}>
        <p className="text-sm text-muted-foreground">{[answers.location, answers.postal_code].join(' · ')}</p>
      </Question>
    )
  }
  return (
    <div className="flex gap-3">
      {residence.map((key) => {
        const field = profileField(key)
        const label = key === 'location' ? COMMON_COPY.residence : field.label
        return (
          <div key={key} className={cn('space-y-1.5', key === 'location' ? 'flex-1' : 'w-40')}>
            <Label htmlFor={`wizard-${key}`}>{label}</Label>
            <Input
              id={`wizard-${key}`}
              autoComplete={key === 'postal_code' ? 'postal-code' : 'address-level2'}
              placeholder={field.placeholder}
              value={answers[key]}
              onChange={(event) => onChange({ ...answers, [key]: event.target.value })}
            />
          </div>
        )
      })}
    </div>
  )
}

export function CommonStep({ answers, residence, sponsorship, onChange, onSkip, onContinue }: CommonStepProps) {
  const missing = commonMissing(answers, sponsorship)
  const set = <K extends keyof CommonAnswers>(key: K) => (value: CommonAnswers[K]) => onChange({ ...answers, [key]: value })

  return (
    <div className={cn('flex flex-col items-center gap-6', stepMotion)}>
      <StepIntro className="space-y-2" title={COMMON_COPY.title}>{COMMON_COPY.intro}</StepIntro>

      <div className="w-full space-y-5">
        <Question id="wizard-start_date" label={COMMON_COPY.startDate}>
          <StartDateSelect value={answers.start_date} onChange={set('start_date')} />
        </Question>
        <YesNoQuestion label={NON_COMPETE.label} help={NON_COMPETE.help} value={answers.non_compete} onChange={set('non_compete')} />
        <YesNoQuestion
          label={GOVERNMENT_OFFICIAL.label} help={GOVERNMENT_OFFICIAL.help} value={answers.government_official}
          onChange={set('government_official')}
        />
        {sponsorship && SPONSORSHIP_KEYS.map((key) => {
          const field = profileField(key)
          return <YesNoQuestion key={key} label={field.label} help={field.help} value={answers[key]} onChange={set(key)} />
        })}
        <Eligibility answers={answers} onChange={onChange} />
        <Residence answers={answers} residence={residence} onChange={onChange} />
        <Question id="wizard-languages" label={COMMON_COPY.languages} help="Press Enter after each one.">
          <TagInput
            id="wizard-languages"
            value={answers.languages}
            placeholder={profileField('languages').placeholder}
            onChange={set('languages')}
          />
        </Question>
        <div className="flex gap-3">
          {(['preferred_name', 'pronouns'] as const).map((key) => {
            const field = profileField(key)
            return (
              <div key={key} className="flex-1 space-y-1.5">
                <Label htmlFor={`wizard-${key}`}>{field.label}</Label>
                <Input
                  id={`wizard-${key}`}
                  autoComplete={key === 'preferred_name' ? 'nickname' : 'off'}
                  placeholder="Optional"
                  value={answers[key]}
                  onChange={(event) => set(key)(event.target.value)}
                />
              </div>
            )
          })}
        </div>
        <Question label={COMMON_COPY.agreements} help={COMMON_COPY.agreementsHelp}>
          <SegmentedToggle
            label={COMMON_COPY.agreements}
            options={AGREEMENT_CHOICES}
            value={answers.agreements}
            onChange={set('agreements')}
          />
        </Question>
      </div>

      {missing.length > 0 && (
        <p className="text-xs text-muted-foreground" aria-live="polite">
          To continue, answer: {missing.map(labelOf).join(', ')}
        </p>
      )}

      <StepActions disabled={missing.length > 0} onSkip={onSkip} onContinue={onContinue} />
    </div>
  )
}
