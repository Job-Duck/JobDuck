import { Fragment, type ReactNode } from 'react'
import { ExternalLinkIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { type ResumeJSON, type Section, bulletSourceAt, contactHref } from '@/lib/cvs'
import { cvBlock } from '@/lib/cv-pagination'
import {
  CONTACT_FIELDS, type ContactField, addBullet, moveBullet, moveItem, removeBullet, replaceAt, sectionHeading, setBullet,
} from '@/lib/cv-edit'
import { cn } from '@/lib/utils'
import { BulletSourceMarker } from './bullet-source-marker'
import { ContactLink } from './contact-link'
import { InlineText } from './inline-text'
import { RESUME_CLASSES } from './resume-document'
import { SectionRenderer } from './section-renderer'
import { EDIT_CONTROL_CLASS, SortableItem, SortableList } from './sortable-list'

type Entry = NonNullable<Section['entries']>[number]
type EducationEntry = NonNullable<Section['education_entries']>[number]
type SkillGroup = NonNullable<Section['groups']>[number]

const ENTRY_TYPES = new Set(['experience', 'volunteer', 'teaching', 'projects'])
const SKILL_TYPES = new Set(['skills', 'technical_skills', 'soft_skills'])

const SECTION_CONTROLS = 'right-full mr-9'
const ENTRY_CONTROLS = 'right-full mr-3.5 top-3'
const BULLET_CONTROLS = 'left-full ml-1 top-[var(--cv-page-push,0px)]'

const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}-${index}`)

interface EditorProps<T> {
  value: T
  onChange: (value: T) => void
}

function EntryEditor({ value: entry, onChange }: EditorProps<Entry>) {
  const name = entry.title || entry.organization || 'entry'
  return (
    <div className="mb-3">
      <div {...cvBlock(entry.bullets.length > 0)}>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="mt-3 mb-0.5 flex-1 text-sm font-semibold text-neutral-950">
            <InlineText label="Title" value={entry.title} onChange={(title) => onChange({ ...entry, title })} />
          </h3>
          <span className="w-44 shrink-0 text-xs text-neutral-600">
            <InlineText label="Dates" className="text-right" value={entry.dates} onChange={(dates) => onChange({ ...entry, dates })} />
          </span>
        </div>
        <p className="mb-1 flex items-baseline gap-1 text-[13px] text-neutral-700">
          <span className="font-semibold">
            <InlineText label="Organization" className="w-auto min-w-12 field-sizing-content" value={entry.organization} onChange={(organization) => onChange({ ...entry, organization })} />
          </span>
          <span aria-hidden="true">·</span>
          <span className="flex-1">
            <InlineText label="Location" value={entry.location ?? ''} onChange={(location) => onChange({ ...entry, location })} />
          </span>
        </p>
        {entry.subtitle != null && entry.subtitle !== '' && (
          <p className="mb-1 text-[12.5px] text-neutral-600 italic">
            <InlineText label="Subtitle" value={entry.subtitle} onChange={(subtitle) => onChange({ ...entry, subtitle })} />
          </p>
        )}
      </div>
      {entry.bullets.length > 0 && (
        <ul className="my-1 list-disc ps-4">
          <SortableList ids={ids('bullet', entry.bullets.length)} onMove={(from, to) => onChange(moveBullet(entry, from, to))}>
            {entry.bullets.map((bullet, index) => {
              const source = bulletSourceAt(entry, index)
              return (
                <SortableItem
                  key={index}
                  as="li"
                  id={`bullet-${index}`}
                  index={index}
                  count={entry.bullets.length}
                  label={`bullet ${index + 1} of ${name}`}
                  onMove={(from, to) => onChange(moveBullet(entry, from, to))}
                  className="my-0.5 ps-0.5"
                  controlsClassName={BULLET_CONTROLS}
                  block={cvBlock()}
                  row
                  extraControls={(
                    <Button
                      type="button" variant="ghost" size="icon-xs" className={EDIT_CONTROL_CLASS}
                      aria-label={`Delete bullet ${index + 1} of ${name}`} onClick={() => onChange(removeBullet(entry, index))}
                    >
                      <Trash2Icon />
                    </Button>
                  )}
                >
                  {source && <BulletSourceMarker source={source} />}
                  <InlineText label={`Bullet ${index + 1}`} value={bullet} onChange={(text) => onChange(setBullet(entry, index, text))} />
                </SortableItem>
              )
            })}
          </SortableList>
        </ul>
      )}
      <Button
        type="button" variant="ghost" size="xs" className="h-5 text-neutral-500 print:hidden"
        onClick={() => onChange(addBullet(entry))}
      >
        <PlusIcon data-icon="inline-start" />
        Add Bullet
      </Button>
    </div>
  )
}

function EducationEditor({ value: entry, onChange }: EditorProps<EducationEntry>) {
  return (
    <div className="mb-3">
      <div {...cvBlock((entry.details ?? []).length > 0)}>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="mt-3 mb-0.5 flex-1 text-sm font-semibold text-neutral-950">
            <InlineText label="Degree" value={entry.degree} onChange={(degree) => onChange({ ...entry, degree })} />
          </h3>
          <span className="w-44 shrink-0 text-xs text-neutral-600">
            <InlineText label="Dates" className="text-right" value={entry.dates} onChange={(dates) => onChange({ ...entry, dates })} />
          </span>
        </div>
        <p className="mb-1 flex items-baseline gap-1 text-[13px] text-neutral-700">
          <span className="font-semibold">
            <InlineText label="School" className="w-auto min-w-12 field-sizing-content" value={entry.school} onChange={(school) => onChange({ ...entry, school })} />
          </span>
          <span aria-hidden="true">· GPA:</span>
          <span className="flex-1">
            <InlineText label="GPA" value={entry.gpa ?? ''} onChange={(gpa) => onChange({ ...entry, gpa })} />
          </span>
        </p>
      </div>
      {(entry.details ?? []).map((detail, index) => (
        <p key={index} {...cvBlock()} className="my-0.5 ps-4 text-[13px]">
          <InlineText
            label={`Detail ${index + 1}`} value={detail}
            onChange={(text) => onChange({ ...entry, details: replaceAt(entry.details ?? [], index, text) })}
          />
        </p>
      ))}
    </div>
  )
}

function SkillGroupEditor({ value: group, onChange }: EditorProps<SkillGroup>) {
  return (
    <p {...cvBlock()} className="mb-1.5 flex items-baseline gap-1">
      <span className="font-bold">
        <InlineText label="Skill group" className="w-auto field-sizing-content" value={group.label} onChange={(label) => onChange({ ...group, label })} />
      </span>
      <span aria-hidden="true">:</span>
      <span className="flex-1">
        <InlineText label={`${group.label || 'Skill group'} skills`} value={group.items} onChange={(items) => onChange({ ...group, items })} />
      </span>
    </p>
  )
}

/** A reorderable list of a section's entries, each edited by `render`. */
function EntryList<T>({ items, label, onChange, render }: {
  items: T[]
  label: (item: T) => string
  onChange: (items: T[]) => void
  render: (item: T, change: (item: T) => void) => ReactNode
}) {
  const move = (from: number, to: number) => onChange(moveItem(items, from, to))
  return (
    <SortableList ids={ids('entry', items.length)} onMove={move}>
      {items.map((item, index) => (
        <SortableItem
          key={index} id={`entry-${index}`} index={index} count={items.length} label={label(item)} onMove={move}
          controlsClassName={ENTRY_CONTROLS}
        >
          {render(item, (next) => onChange(replaceAt(items, index, next)))}
        </SortableItem>
      ))}
    </SortableList>
  )
}

function SectionBody({ value: section, onChange }: EditorProps<Section>) {
  if (ENTRY_TYPES.has(section.type) && section.entries) {
    return (
      <EntryList
        items={section.entries}
        label={(entry) => `entry ${entry.title || entry.organization}`}
        onChange={(entries) => onChange({ ...section, entries })}
        render={(entry, change) => <EntryEditor value={entry} onChange={change} />}
      />
    )
  }
  if (section.type === 'education' && section.education_entries) {
    return (
      <EntryList
        items={section.education_entries}
        label={(entry) => `entry ${entry.degree || entry.school}`}
        onChange={(education_entries) => onChange({ ...section, education_entries })}
        render={(entry, change) => <EducationEditor value={entry} onChange={change} />}
      />
    )
  }
  if (SKILL_TYPES.has(section.type) && section.groups) {
    return (
      <EntryList
        items={section.groups}
        label={(group) => `skill group ${group.label}`}
        onChange={(groups) => onChange({ ...section, groups })}
        render={(group, change) => <SkillGroupEditor value={group} onChange={change} />}
      />
    )
  }
  if (section.content !== undefined) {
    return (
      <p {...cvBlock()} className="mb-1.5">
        <InlineText label="Section text" multiline value={section.content} onChange={(content) => onChange({ ...section, content })} />
      </p>
    )
  }
  return <SectionRenderer section={section} />
}

interface ContactFieldEditorProps {
  label: string
  value: string
  href: string | null
  onChange: (text: string) => void
}

/**
 * One contact detail edited in place. Its link sits in a small button above the text, shown on hover or focus, so a
 * click on the text always starts editing and the line keeps its layout.
 */
function ContactFieldEditor({ label, value, href, onChange }: ContactFieldEditorProps) {
  return (
    <span className="group/contact relative inline-flex">
      <InlineText label={label} className="w-auto min-w-12 field-sizing-content" value={value} onChange={onChange} />
      {href && (
        <ContactLink
          href={href}
          aria-label={`Open ${label}`}
          title={`Open ${label}`}
          className={cn(
            'absolute -top-4 right-0 hidden size-4 items-center justify-center rounded-sm bg-white text-neutral-500 shadow-sm ring-1 ring-neutral-200 hover:text-blue-600',
            'group-hover/contact:inline-flex group-focus-within/contact:inline-flex focus-visible:inline-flex',
          )}
        >
          <ExternalLinkIcon className="size-3" aria-hidden />
        </ContactLink>
      )}
    </span>
  )
}

function ContactEditor({ value: contact, onChange }: EditorProps<ResumeJSON['header']['contact']>) {
  const set = (key: ContactField, text: string) => onChange({ ...contact, [key]: text })
  return (
    <p {...cvBlock(true)} className={cn(RESUME_CLASSES.contact, 'flex flex-wrap items-baseline gap-x-1')}>
      {CONTACT_FIELDS.map(({ key, label }, index) => (
        <Fragment key={key}>
          {index > 0 && <span aria-hidden="true">|</span>}
          <ContactFieldEditor label={label} value={contact[key] ?? ''} href={contactHref(key, contact[key] ?? '')} onChange={(text) => set(key, text)} />
        </Fragment>
      ))}
    </p>
  )
}

/**
 * The CV sheet's content in edit mode: every text edits in place in the sheet's own typography, sections, entries and
 * bullets reorder by dragging or with their up and down buttons, and bullets can be added and deleted. No control prints.
 */
export function ResumeEditor({ value: resume, onChange }: EditorProps<ResumeJSON>) {
  const { header } = resume
  const setHeader = (next: Partial<ResumeJSON['header']>) => onChange({ ...resume, header: { ...header, ...next } })
  const moveSection = (from: number, to: number) => onChange({ ...resume, sections: moveItem(resume.sections, from, to) })
  return (
    <article className={RESUME_CLASSES.article}>
      <h1 {...cvBlock(true)} className={RESUME_CLASSES.name}>
        <InlineText label="Name" value={header.name} onChange={(name) => setHeader({ name })} />
      </h1>
      <ContactEditor value={header.contact} onChange={(contact) => setHeader({ contact })} />
      <p {...cvBlock(true)} className={RESUME_CLASSES.title}>
        <InlineText label="Title" value={header.title} onChange={(title) => setHeader({ title })} />
      </p>
      <p {...cvBlock()} className={RESUME_CLASSES.summary}>
        <InlineText label="Summary" multiline value={header.summary} onChange={(summary) => setHeader({ summary })} />
      </p>
      <SortableList ids={ids('section', resume.sections.length)} onMove={moveSection}>
        {resume.sections.map((section, index) => {
          const change = (next: Section) => onChange({ ...resume, sections: replaceAt(resume.sections, index, next) })
          return (
            <SortableItem
              key={index} id={`section-${index}`} index={index} count={resume.sections.length}
              label={`section ${sectionHeading(section)}`} onMove={moveSection} controlsClassName={cn(SECTION_CONTROLS, 'top-5')}
            >
              <section>
                <h2 {...cvBlock(true)} className={RESUME_CLASSES.heading}>
                  <InlineText
                    label="Section heading" className="uppercase" value={section.label ?? sectionHeading(section)}
                    onChange={(label) => change({ ...section, label })}
                  />
                </h2>
                <SectionBody value={section} onChange={change} />
              </section>
            </SortableItem>
          )
        })}
      </SortableList>
    </article>
  )
}
