import { type ReactNode, useEffect, useState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { APPLICATIONS_FETCH_LIMIT, applicationsPath, fetchJSON } from '@/lib/api'
import { applicationName, nameLine } from '@/lib/display-name'
import {
  CONTACT_DEGREES, type ContactDraft, NO_VALUE, contactChannelLabel, contactDegreeLabel, contactRoleLabel,
} from '@/lib/network'
import type { ApplicationRow } from '@/lib/types'
import { type FilterItem, FilterSelect } from '@/views/network/filter-select'

function useApplicationItems(): FilterItem[] {
  const [rows, setRows] = useState<ApplicationRow[]>([])
  useEffect(() => {
    let live = true
    fetchJSON<ApplicationRow[]>(applicationsPath({ limit: APPLICATIONS_FETCH_LIMIT }))
      .then((next) => { if (live) setRows(next) }, () => undefined)
    return () => { live = false }
  }, [])
  return [{ value: NO_VALUE, label: 'None' }, ...rows.map((row) => ({ value: String(row.id), label: nameLine(applicationName(row)) }))]
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-muted-foreground">{label}</Label>
      {children}
    </div>
  )
}

interface ContactFieldsProps {
  idPrefix: string
  draft: ContactDraft
  roles: string[]
  channels: string[]
  onChange: (draft: ContactDraft) => void
  editing?: boolean
}

/** The contact form's fields: the ones a new contact takes, and with editing the rest of its descriptive fields. */
export function ContactFields({ idPrefix, draft, roles, channels, onChange, editing = false }: ContactFieldsProps) {
  const applicationItems = useApplicationItems()
  const set = (patch: Partial<ContactDraft>) => onChange({ ...draft, ...patch })
  const id = (field: string) => `${idPrefix}-${field}`
  const text = (field: 'name' | 'company' | 'title' | 'department' | 'team', label: string, required = false) => (
    <Field id={id(field)} label={label}>
      <Input id={id(field)} required={required} value={draft[field]} onChange={(event) => set({ [field]: event.target.value })} />
    </Field>
  )
  const roleItems = roles.map((value) => ({ value, label: contactRoleLabel(value) }))
  const channelItems = [{ value: NO_VALUE, label: 'None' }, ...channels.map((value) => ({ value, label: contactChannelLabel(value) }))]
  const degreeItems = [
    { value: NO_VALUE, label: 'Unknown' },
    ...CONTACT_DEGREES.map((degree) => ({ value: String(degree), label: contactDegreeLabel(degree) })),
  ]

  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {text('name', 'Name', true)}
        {text('company', 'Company', true)}
        <Field id={id('role')} label="Role">
          <FilterSelect id={id('role')} label="Role" items={roleItems} value={draft.role} onChange={(role) => set({ role })} />
        </Field>
        <Field id={id('channel')} label="Channel">
          <FilterSelect id={id('channel')} label="Channel" items={channelItems} value={draft.channel} onChange={(channel) => set({ channel })} />
        </Field>
        {editing && text('title', 'Title')}
        {editing && (
          <Field id={id('degree')} label="Degree">
            <FilterSelect id={id('degree')} label="Degree" items={degreeItems} value={draft.degree} onChange={(degree) => set({ degree })} />
          </Field>
        )}
        {editing && text('department', 'Department')}
        {editing && text('team', 'Team')}
      </div>
      <Field id={id('profile-url')} label="Profile URL">
        <Input
          id={id('profile-url')}
          type="url"
          placeholder="https://"
          value={draft.profile_url}
          onChange={(event) => set({ profile_url: event.target.value })}
        />
      </Field>
      <Field id={id('email')} label="Email">
        <Input id={id('email')} type="email" value={draft.email} onChange={(event) => set({ email: event.target.value })} />
      </Field>
      <Field id={id('application')} label="Application">
        <FilterSelect
          id={id('application')}
          label="Application"
          items={applicationItems}
          value={draft.application_id}
          onChange={(application_id) => set({ application_id })}
        />
      </Field>
      {!editing && (
        <Field id={id('note')} label="Note">
          <Textarea
            id={id('note')}
            rows={2}
            placeholder="How you know them, or why they matter (optional)"
            value={draft.note}
            onChange={(event) => set({ note: event.target.value })}
          />
        </Field>
      )}
    </div>
  )
}
