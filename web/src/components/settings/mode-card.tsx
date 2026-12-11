import { useId } from 'react'
import { GanCard, GanCardContent, GanCardDescription, GanCardHeader, GanCardTitle } from '@/components/composed/gan-card'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import type { Draft } from '@/lib/forms'
import { changedSettingLabels, currentMode, modeChoices, withSettingsMode } from '@/lib/settings-modes'
import { cn } from '@/lib/utils'
import { SETTINGS_TWO_COLUMNS } from './layout'

/** The mode picker: fills the shared settings draft with a mode's apply and track values; the Save bar saves them. */
export function ModeCard({ draft, original, onChange }: { draft: Draft; original: Draft; onChange: (draft: Draft) => void }) {
  const titleId = useId()
  const changed = changedSettingLabels(draft, original)
  return (
    <GanCard variant="static">
      <GanCardHeader>
        <GanCardTitle><h2 id={titleId}>Mode</h2></GanCardTitle>
        <GanCardDescription>A mode sets the Applying, consent and email settings in one go. Save to keep it.</GanCardDescription>
      </GanCardHeader>
      <GanCardContent className="@container space-y-4">
        <RadioGroup
          aria-labelledby={titleId}
          value={currentMode(draft)}
          onValueChange={(next) => onChange(withSettingsMode(draft, next))}
          className={cn('grid gap-3', SETTINGS_TWO_COLUMNS)}
        >
          {modeChoices(draft).map((choice) => (
            <Label key={choice.value} className="flex items-start gap-3 rounded-lg border p-4 cursor-pointer has-data-checked:border-primary">
              <RadioGroupItem value={choice.value} className="mt-0.5" />
              <span className="space-y-0.5">
                <span className="block text-base">{choice.title}</span>
                <span className="block text-sm font-normal text-muted-foreground">{choice.description}</span>
              </span>
            </Label>
          ))}
        </RadioGroup>
        {changed.length > 0 && (
          <p role="status" className="text-sm text-muted-foreground">
            Changed, not saved yet: {changed.join(', ')}
          </p>
        )}
      </GanCardContent>
    </GanCard>
  )
}
