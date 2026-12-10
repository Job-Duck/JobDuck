import { useEffect } from 'react'
import { go } from '@/hooks/use-hash-route'
import { GanCard, GanCardContent, GanCardDescription, GanCardHeader, GanCardTitle } from '@/components/composed/gan-card'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import { SettingsGroups, SettingsSaveBar } from '@/components/settings/settings-groups'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { DocForm } from '@/hooks/use-doc-form'
import { type Draft, settingsTab, visibleSettingsTabs } from '@/lib/forms'
import { changedSettingLabels, currentMode, modeChoices, withSettingsMode } from '@/lib/settings-modes'
import type { PermissionsView } from '@/lib/types'

function ModeCard({ draft, original, onChange }: { draft: Draft; original: Draft; onChange: (draft: Draft) => void }) {
  const changed = changedSettingLabels(draft, original)
  return (
    <GanCard variant="static">
      <GanCardHeader>
        <GanCardTitle><h2 id="settings-mode-title">Mode</h2></GanCardTitle>
        <GanCardDescription>A mode sets the Applying, consent and email settings in one go. Save to keep it.</GanCardDescription>
      </GanCardHeader>
      <GanCardContent className="space-y-4">
        <RadioGroup
          aria-labelledby="settings-mode-title"
          value={currentMode(draft)}
          onValueChange={(next) => onChange(withSettingsMode(draft, next))}
          className="grid gap-3 sm:grid-cols-2"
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

export function SettingsView({ form, active, section }: { form: DocForm<PermissionsView>; active: boolean; section: string | null }) {
  const { loaded, load, view, draft, original, version, setDraft, loadError } = form

  useEffect(() => {
    if (active && !loaded) void load()
  }, [active, loaded, load])

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="space-y-6">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Manage what Job Duck may do on your behalf.
        </p>
        <Separator />
      </div>

      {loadError && <LoadError message={loadError} onRetry={() => void load()} />}

      {!view || !draft ? (!loadError && <LoadSkeleton />) : (
        <div key={version} className="space-y-6">
          <Tabs value={settingsTab(section, draft)} onValueChange={(tab) => go('settings', String(tab))}>
            <TabsList variant="line" aria-label="Settings sections" className="max-w-full justify-start overflow-x-auto">
              {visibleSettingsTabs(draft).map(([id, label]) => <TabsTrigger key={id} value={id}>{label}</TabsTrigger>)}
            </TabsList>
            {visibleSettingsTabs(draft).map(([id]) => (
              <TabsContent key={id} value={id} className="flex flex-col gap-6 pt-4">
                {id === 'general' && original && <ModeCard draft={draft} original={original} onChange={setDraft} />}
                <SettingsGroups formName="settings" tab={id} draft={draft} onChange={setDraft} />
              </TabsContent>
            ))}
          </Tabs>
          <SettingsSaveBar form={form} />
          <p className="text-xs text-muted-foreground">Stored in {view.path}</p>
        </div>
      )}
    </div>
  )
}
