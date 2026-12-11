import { FieldControl } from '@/components/fields/field-control'
import { LoadSkeleton } from '@/components/load-states'
import { GanCard, GanCardContent, GanCardDescription, GanCardHeader, GanCardTitle } from '@/components/composed/gan-card'
import { SaveBar } from '@/components/save-bar'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { DocForm } from '@/hooks/use-doc-form'
import { useAgentStatus } from '@/hooks/use-agent-status'
import { withAgentChoices } from '@/lib/agent-settings'
import { saveDirty } from '@/lib/form-answers'
import {
  AGENT_GROUP_TITLE, type Draft, type Field, type SettingsGroup, type SettingsTabId, editsProfile, fieldId, visibleFields, visibleSettingsGroups,
  withField,
} from '@/lib/forms'
import { getPath } from '@/lib/paths'
import type { SettingsFileView } from '@/lib/types'
import { cn } from '@/lib/utils'
import { CareerDnaCard } from './career-dna-card'
import { CvTailoringCard } from './cv-tailoring-card'
import { FormAnswersCard } from './form-answers-card'
import { useProfileForm } from './profile-form-context'
import { SETTINGS_TWO_COLUMNS } from './layout'

interface FieldProps {
  formName: string
  field: Field
  draft: Draft
  onChange: (draft: Draft) => void
}

function SwitchRow({ formName, field, draft, onChange }: FieldProps) {
  return (
    <Label className="flex items-center justify-between rounded-lg border p-4 gap-4 col-span-full cursor-pointer">
      <span className="space-y-0.5">
        <span className="block text-base">{field.label}</span>
        {field.help && <span className="block text-sm font-normal text-muted-foreground">{field.help}</span>}
      </span>
      <Switch
        id={fieldId(formName, field)}
        checked={Boolean(getPath(draft, field.key))}
        onCheckedChange={(on) => onChange(withField(draft, field, on))}
      />
    </Label>
  )
}

interface GroupProps {
  formName: string
  group: SettingsGroup
  draft: Draft
  onChange: (draft: Draft) => void
}

function SettingsCard({ formName, group, draft, onChange }: GroupProps) {
  return (
    <GanCard variant="static">
      <GanCardHeader>
        <GanCardTitle><h2>{group.title}</h2></GanCardTitle>
        {group.help && <GanCardDescription>{group.help}</GanCardDescription>}
      </GanCardHeader>
      <GanCardContent className="@container">
        <div className={cn('grid gap-4', SETTINGS_TWO_COLUMNS)}>
          {visibleFields(group, draft).map((field) => field.type === 'switch'
            ? <SwitchRow key={field.key} formName={formName} field={field} draft={draft} onChange={onChange} />
            : (
              <FieldControl
                key={field.key}
                formName={formName}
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

interface SettingsGroupsProps {
  /** Prefixes every control's id, so the Settings page and a sheet showing the same tab never share an id. */
  formName: string
  tab: SettingsTabId
  draft: Draft
  onChange: (draft: Draft) => void
}

interface StoreDraft {
  draft: Draft
  onChange: (draft: Draft) => void
}

function GroupCard({ formName, group, settings, profile, agentGroup }: {
  formName: string
  group: SettingsGroup
  settings: StoreDraft
  profile: StoreDraft
  agentGroup: (group: SettingsGroup) => SettingsGroup
}) {
  switch (group.view) {
    case 'cv-tailoring':
      return <CvTailoringCard formName={formName} group={group} draft={settings.draft} onChange={settings.onChange} />
    case 'career-dna':
      return <CareerDnaCard formName={formName} group={group} profile={profile.draft} onChange={profile.onChange} />
    case 'form-answers':
      return <FormAnswersCard formName={formName} group={group} profile={profile} settings={settings} />
    default: {
      const store = group.store === 'profile' ? profile : settings
      return <SettingsCard formName={formName} group={agentGroup(group)} draft={store.draft} onChange={store.onChange} />
    }
  }
}

/**
 * The cards of one settings tab, drawn the same on the Settings page and in a page's Settings sheet. A card of profile
 * answers edits the shared profile form, so the Profile page and the welcome wizard show the same values.
 */
export function SettingsGroups({ formName, tab, draft, onChange }: SettingsGroupsProps) {
  const agent = useAgentStatus()
  const profileForm = useProfileForm()
  const agentGroup = (group: SettingsGroup) => (group.title === AGENT_GROUP_TITLE ? withAgentChoices(group, agent?.hosts ?? [], draft) : group)
  return visibleSettingsGroups(tab, draft).map((group) => {
    if (editsProfile(group) && !profileForm.draft) return <LoadSkeleton key={group.title} />
    return (
      <GroupCard
        key={group.title}
        formName={formName}
        group={group}
        settings={{ draft, onChange }}
        profile={{ draft: profileForm.draft ?? {}, onChange: profileForm.setDraft }}
        agentGroup={agentGroup}
      />
    )
  })
}

/** Saves to /api/settings at the revision the settings were loaded at; Discard reloads them. */
export function SettingsSaveBar({ form }: { form: DocForm<SettingsFileView> }) {
  return <SaveBar {...form} onSave={() => void form.save()} onDiscard={() => void form.load()} />
}

/** One Save for the settings and the profile, for a tab whose cards edit both. */
export function SettingsAndProfileSaveBar({ forms }: { forms: readonly [DocForm<unknown>, DocForm<unknown>] }) {
  const error = forms.find((form) => form.error)?.error ?? null
  const dirty = forms.some((form) => form.dirty)
  return (
    <SaveBar
      dirty={dirty}
      saving={forms.some((form) => form.saving)}
      saved={!error && !dirty && forms.some((form) => form.saved)}
      error={error}
      onSave={() => void saveDirty(forms)}
      onDiscard={() => forms.forEach((form) => void form.load())}
    />
  )
}
