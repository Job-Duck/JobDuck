import { FieldControl } from '@/components/fields/field-control'
import { GanCard, GanCardContent, GanCardDescription, GanCardHeader, GanCardTitle } from '@/components/composed/gan-card'
import { SaveBar } from '@/components/save-bar'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { DocForm } from '@/hooks/use-doc-form'
import { useAgentStatus } from '@/hooks/use-agent-status'
import { withAgentChoices } from '@/lib/agent-settings'
import {
  AGENT_GROUP_TITLE, type Draft, type Field, type SettingsGroup, type SettingsTabId, fieldId, visibleFields, visibleSettingsGroups, withField,
} from '@/lib/forms'
import { getPath } from '@/lib/paths'
import type { PermissionsView } from '@/lib/types'
import { cn } from '@/lib/utils'
import { CvTailoringCard } from './cv-tailoring-card'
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

/** The cards of one settings tab, drawn the same on the Settings page and in a page's Settings sheet. */
export function SettingsGroups({ formName, tab, draft, onChange }: SettingsGroupsProps) {
  const agent = useAgentStatus()
  return visibleSettingsGroups(tab, draft).map((group) => (
    group.view === 'cv-tailoring'
      ? <CvTailoringCard key={group.title} formName={formName} group={group} draft={draft} onChange={onChange} />
      : (
        <SettingsCard
          key={group.title}
          formName={formName}
          group={group.title === AGENT_GROUP_TITLE ? withAgentChoices(group, agent?.hosts ?? [], draft) : group}
          draft={draft}
          onChange={onChange}
        />
      )
  ))
}

/** Saves to /api/permissions at the revision the settings were loaded at; Discard reloads them. */
export function SettingsSaveBar({ form }: { form: DocForm<PermissionsView> }) {
  return <SaveBar {...form} onSave={() => void form.save()} onDiscard={() => void form.load()} />
}
