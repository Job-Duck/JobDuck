import { useEffect } from 'react'
import { go } from '@/hooks/use-hash-route'
import { GanCard, GanCardContent, GanCardDescription, GanCardHeader, GanCardTitle } from '@/components/composed/gan-card'
import { FieldControl } from '@/components/fields/field-control'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import { SaveBar } from '@/components/save-bar'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Switch } from '@/components/ui/switch'
import type { DocForm } from '@/hooks/use-doc-form'
import { useAgentStatus } from '@/hooks/use-agent-status'
import { withAgentChoices } from '@/lib/agent-settings'
import { AGENT_GROUP_TITLE, type Draft, type Field, type SettingsGroup, SETTINGS_GROUPS, fieldId, settingsTab, visibleFields, visibleSettingsTabs, withField } from '@/lib/forms'
import { getPath } from '@/lib/paths'
import { CvTailoringCard } from './cv-tailoring-card'
import { changedSettingLabels, currentMode, modeChoices, withSettingsMode } from '@/lib/settings-modes'
import type { PermissionsView } from '@/lib/types'

interface FieldProps {
  field: Field
  draft: Draft
  onChange: (draft: Draft) => void
}

function SwitchRow({ field, draft, onChange }: FieldProps) {
  const id = fieldId('settings', field)
  return (
    <Label className="flex items-center justify-between rounded-lg border p-4 gap-4 sm:col-span-2 cursor-pointer">
      <span className="space-y-0.5">
        <span className="block text-base">{field.label}</span>
        {field.help && <span className="block text-sm font-normal text-muted-foreground">{field.help}</span>}
      </span>
      <Switch
        id={id}
        checked={Boolean(getPath(draft, field.key))}
        onCheckedChange={(on) => onChange(withField(draft, field, on))}
      />
    </Label>
  )
}

function SettingsCard({ group, draft, onChange }: { group: SettingsGroup; draft: Draft; onChange: (draft: Draft) => void }) {
  return (
    <GanCard variant="static">
      <GanCardHeader>
        <GanCardTitle><h2>{group.title}</h2></GanCardTitle>
        {group.help && <GanCardDescription>{group.help}</GanCardDescription>}
      </GanCardHeader>
      <GanCardContent>
        <div className="grid gap-4 sm:grid-cols-2">
          {visibleFields(group, draft).map((field) => field.type === 'switch'
            ? <SwitchRow key={field.key} field={field} draft={draft} onChange={onChange} />
            : (
              <FieldControl
                key={field.key}
                formName="settings"
                field={field}
                value={getPath(draft, field.key)}
                onChange={(value) => onChange(withField(draft, field, value))}
              />
            ))}
        </div>
      </GanCardContent>
    </GanCard>
  )
}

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
  const agent = useAgentStatus()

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
                {SETTINGS_GROUPS.filter((group) => group.tab === id && (!group.when || group.when(draft))).map((group) => (
                  group.view === 'cv-tailoring'
                    ? <CvTailoringCard key={group.title} group={group} draft={draft} onChange={setDraft} />
                    : (
                      <SettingsCard
                        key={group.title}
                        group={group.title === AGENT_GROUP_TITLE ? withAgentChoices(group, agent?.hosts ?? [], draft) : group}
                        draft={draft}
                        onChange={setDraft}
                      />
                    )
                ))}
              </TabsContent>
            ))}
          </Tabs>
          <SaveBar {...form} onSave={() => void form.save()} onDiscard={() => void load()} />
          <p className="text-xs text-muted-foreground">Stored in {view.path}</p>
        </div>
      )}
    </div>
  )
}
