import { useState } from 'react'
import { NumberInput } from '@/components/fields/number-input'
import { TagInput } from '@/components/fields/tag-input'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { choicesWith, profileField, YES_NO } from '@/lib/forms'
import { inferTrack, pruneToTrack, TRACKS, type Track } from '@/lib/seniority'
import { cn } from '@/lib/utils'
import { currencyOf, isRelocating, type Targets } from '@/lib/wizard-targets'
import { LocationPicker } from '@/components/fields/location-picker'
import { SegmentedToggle } from '@/components/fields/segmented-toggle'
import { SeniorityPicker } from '@/components/fields/seniority-picker'
import { StepActions, StepIntro, stepMotion } from '@/views/welcome/step-parts'

const PAY_FLOOR = profileField('pay_floor')
const CURRENCY = profileField('currency')
const START_DATE = profileField('start_date')
const RELOCATION_LOCATIONS = profileField('relocation_locations')
const SALARY_STEP = 1000
const CURRENCY_CODE_LENGTH = 3

const labelOf = (key: string) => profileField(key).label

interface TargetsStepProps {
  targets: Targets
  missing: readonly string[]
  onChange: (targets: Targets) => void
  onSkip: () => void
  onContinue: () => Promise<void>
}

export function TargetsStep({ targets, missing, onChange, onSkip, onContinue }: TargetsStepProps) {
  const [track, setTrack] = useState<Track>(() => inferTrack(targets.seniority))
  const count = targets.target_titles.length
  const label = count > 0 ? `Continue With ${count} Role${count > 1 ? 's' : ''}` : 'Continue'

  const switchTrack = (next: Track) => {
    setTrack(next)
    onChange({ ...targets, seniority: pruneToTrack(targets.seniority, next) })
  }

  return (
    <div className={cn('flex flex-col items-center gap-6', stepMotion)}>
      <StepIntro className="space-y-2" title="What Are You Looking For?">
        Job Duck only suggests postings that match these. Press Enter after each title.{' '}
        {count > 0 && (
          <>
            <span className="font-medium text-foreground">{count}</span> selected
            {' · '}
            <button
              type="button"
              onClick={() => onChange({ ...targets, target_titles: [] })}
              className="text-muted-foreground underline hover:text-foreground"
            >
              clear
            </button>
          </>
        )}
      </StepIntro>

      <div className="w-full space-y-5">
        <div className="space-y-1.5">
          <Label htmlFor="wizard-target_titles">Target Titles</Label>
          <TagInput
            id="wizard-target_titles"
            value={targets.target_titles}
            placeholder="e.g. Software Engineer"
            onChange={(target_titles) => onChange({ ...targets, target_titles })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wizard-locations">Cities or Regions</Label>
          <LocationPicker
            id="wizard-locations"
            value={targets.locations}
            onChange={(locations) => onChange({ ...targets, locations })}
          />
        </div>
        <div className="space-y-1.5">
          <p className="text-sm leading-none font-medium">Open To Relocating?</p>
          <SegmentedToggle
            label="Open To Relocating?"
            options={YES_NO}
            value={targets.relocation ?? ''}
            onChange={(relocation) => onChange({ ...targets, relocation })}
          />
        </div>
        {isRelocating(targets) && (
          <div className="space-y-1.5">
            <Label htmlFor="wizard-relocation_locations">{RELOCATION_LOCATIONS.label}</Label>
            <LocationPicker
              id="wizard-relocation_locations"
              value={targets.relocation_locations}
              onChange={(relocation_locations) => onChange({ ...targets, relocation_locations })}
            />
          </div>
        )}
        <div className="space-y-1.5">
          <p className="text-sm leading-none font-medium">Career Track</p>
          <SegmentedToggle label="Career Track" options={TRACKS} value={track} onChange={switchTrack} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wizard-seniority">Seniority</Label>
          <SeniorityPicker
            id="wizard-seniority"
            track={track}
            value={targets.seniority}
            onChange={(seniority) => onChange({ ...targets, seniority })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wizard-start_date">When Can You Start?</Label>
          <StartDateSelect value={targets.start_date} onChange={(start_date) => onChange({ ...targets, start_date })} />
        </div>
        <div className="flex gap-3">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="wizard-pay_floor">{PAY_FLOOR.label}</Label>
            <NumberInput
              id="wizard-pay_floor"
              value={targets.pay_floor}
              min={PAY_FLOOR.min}
              step={SALARY_STEP}
              placeholder={PAY_FLOOR.placeholder}
              onChange={(pay_floor) => onChange({ ...targets, pay_floor })}
            />
          </div>
          <div className="w-24 space-y-1.5">
            <Label htmlFor="wizard-currency">{CURRENCY.label}</Label>
            <Input
              id="wizard-currency"
              autoComplete="off"
              maxLength={CURRENCY_CODE_LENGTH}
              value={targets.currency || currencyOf(targets)}
              onChange={(event) => onChange({ ...targets, currency: event.target.value.toUpperCase() })}
            />
          </div>
        </div>
        {PAY_FLOOR.help && <p className="-mt-3 text-xs text-muted-foreground">{PAY_FLOOR.help}</p>}
      </div>

      <p className="text-xs text-muted-foreground" aria-live="polite">
        {count > 0 ? `${count} role${count > 1 ? 's' : ''} selected · remove a title to deselect it` : 'Add a target title to choose roles'}
      </p>

      {missing.length > 0 && (
        <p className="text-xs text-muted-foreground" aria-live="polite">
          To continue, fill in: {missing.map(labelOf).join(', ')}
        </p>
      )}

      <StepActions label={label} disabled={missing.length > 0} onSkip={onSkip} onContinue={onContinue} />
    </div>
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
