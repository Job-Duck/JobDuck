import { Fragment, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import type { MissingField } from '../../../../src/engine/profile/profile-fields'
import { FieldControl } from '@/components/fields/field-control'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import { OnboardingBanner, PROFILE_FORM_ID } from '@/components/onboarding-banner'
import { PendingImportModal } from '@/components/pending-import-modal'
import { SaveBar } from '@/components/save-bar'
import { Badge } from '@/components/ui/badge'
import type { DocForm } from '@/hooks/use-doc-form'
import { usePendingImport } from '@/hooks/use-pending-import'
import { type Draft, type Group, visibleFields, withField } from '@/lib/forms'
import { draftSetIdFromQuery } from '@/lib/fact-drafts'
import { getPath } from '@/lib/paths'
import { hashFor, profileSection } from '@/lib/routing'
import type { ProfileView as ProfileDoc } from '@/lib/types'
import { cn } from '@/lib/utils'
import { FactsView } from '@/views/facts/facts-view'
import { useProfileFacts, type ProfileFacts } from '@/views/facts/use-profile-facts'
import { SkillsView } from '@/views/skills/skills-view'
import { useProfileSkills, type ProfileSkills } from '@/views/skills/use-profile-skills'
import { STILL_NEEDED } from '@/lib/wizard-done'
import { FACTS_SLUG, neededLinks, SKILLS_SLUG, PROFILE_FORM_NAME, PROFILE_SECTIONS, type NeededLink, type SectionBody, type SectionGroup, type SectionItem } from '@/views/profile/profile-sections'

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

const sectionDirty = (body: SectionBody, draft: Draft, original: Draft): boolean =>
  body.kind === 'fields' && body.group.fields.some((field) => !same(getPath(draft, field.key), getPath(original, field.key)))

/** How many proposed items wait in each section that has any, by slug. */
type ProposedCounts = Readonly<Record<string, number>>

interface NavProps {
  groups: SectionGroup[]
  active: string
  proposed: ProposedCounts
  dirty: Set<string>
}

function DirtyDot({ className }: { className: string }) {
  return (
    <>
        <span aria-hidden="true" className={cn('inline-block h-1.5 w-1.5 rounded-full bg-muted-foreground/70 align-middle', className)} />
        <span className="sr-only">, unsaved changes</span>
    </>
  )
}

function SectionLink({ item, active, proposed, dirty, className, dotClassName }: {
  item: SectionItem
  active: boolean
  proposed: number
  dirty: boolean
  className: string
  dotClassName: string
}) {
  return (
    <a
      href={hashFor({ view: 'profile', section: item.slug })}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'rounded-md text-sm outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50',
        className,
        active ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
      )}
    >
      {item.label}
      {dirty && <DirtyDot className={dotClassName} />}
      {proposed > 0 && (
        <Badge variant="secondary" className="ml-1.5 align-middle tabular-nums">
          {proposed}<span className="sr-only"> proposed</span>
        </Badge>
      )}
    </a>
  )
}

function SectionNav({ groups, active, proposed, dirty }: NavProps) {
  return (
    <nav aria-label="Profile sections" className="hidden lg:block w-48 shrink-0 space-y-4 lg:sticky lg:top-6 lg:self-start">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="mb-1.5 px-2 text-[11px] font-medium uppercase tracking-widest text-muted-foreground/50">{group.label}</p>
          <ul className="space-y-0.5">
            {group.items.map((item) => (
              <li key={item.slug}>
                <SectionLink
                  item={item}
                  active={item.slug === active}
                  proposed={proposed[item.slug] ?? 0}
                  dirty={dirty.has(item.slug)}
                  className="block w-full px-2 py-1.5 text-left"
                  dotClassName="ml-1.5"
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}

function SectionPills({ groups, active, proposed, dirty }: NavProps) {
  return (
    <nav aria-label="Profile sections" className="relative overflow-x-auto lg:hidden">
      <div className="flex min-w-max items-center gap-1 pb-2">
        {groups.map((group, index) => (
          <Fragment key={group.label}>
            {index > 0 && <div aria-hidden="true" className="mx-1 h-4 w-px shrink-0 bg-border" />}
            {group.items.map((item) => (
              <SectionLink
                key={item.slug}
                item={item}
                active={item.slug === active}
                proposed={proposed[item.slug] ?? 0}
                dirty={dirty.has(item.slug)}
                className="shrink-0 px-2.5 py-1"
                dotClassName="ml-1"
              />
            ))}
          </Fragment>
        ))}
      </div>
    </nav>
  )
}

function Section({ title, help, children }: { title: ReactNode; help?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-medium">{title}</h2>
      {help && <p className="text-xs text-muted-foreground">{help}</p>}
      {children}
    </section>
  )
}

function FieldsSection({ group, draft, onChange }: { group: Group; draft: Draft; onChange: (draft: Draft) => void }) {
  return (
    <Section title={group.title} help={group.help}>
      <div className="grid gap-3 sm:grid-cols-2">
        {visibleFields(group, draft).map((field) => (
          <FieldControl
            key={field.key}
            formName={PROFILE_FORM_NAME}
            size="compact"
            field={field}
            value={getPath(draft, field.key)}
            onChange={(value) => onChange(withField(draft, field, value))}
          />
        ))}
      </div>
    </Section>
  )
}

const SECTION_ITEMS = PROFILE_SECTIONS.flatMap((group) => group.items)
const FOCUSABLE = 'input, textarea, button'

function focusField(id: string) {
  const target = document.getElementById(id)
  if (!target) return
  target.scrollIntoView({ block: 'center' })
  const control = target.matches(FOCUSABLE) ? target : target.querySelector<HTMLElement>(FOCUSABLE)
  control?.focus({ preventScroll: true })
}

function StillNeeded({ missing, onPick }: { missing: readonly MissingField[]; onPick: (link: NeededLink) => void }) {
  if (missing.length === 0) return null
  return (
    <section aria-labelledby="profile-still-needed" className="space-y-2 rounded-lg border border-dashed p-3">
      <h2 id="profile-still-needed" className="text-sm font-medium">{STILL_NEEDED}</h2>
      <p className="text-xs text-muted-foreground">Job Duck needs these before it can find or apply for you.</p>
      <ul className="flex flex-wrap gap-x-3 gap-y-1">
        {neededLinks(missing).map((link) => (
          <li key={link.key}>
            <a href={link.href} onClick={() => onPick(link)} className="text-sm underline underline-offset-4 hover:text-foreground">
              {link.label}
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

interface BodyProps {
  body: SectionBody
  draft: Draft
  onChange: (draft: Draft) => void
  facts: ProfileFacts
  skills: ProfileSkills
  onProfileSaved: () => void
  version: number
  active: boolean
  experience: unknown
  query: string | undefined
}

function SectionContent({ body, draft, onChange, facts, skills, onProfileSaved, version, active, experience, query }: BodyProps) {
  switch (body.kind) {
    case 'fields':
      return <FieldsSection key={version} group={body.group} draft={draft} onChange={onChange} />
    case 'facts':
      return (
        <FactsView
          {...facts}
          active={active}
          experience={experience}
          draftSetId={draftSetIdFromQuery(query)}
          onProfileSaved={onProfileSaved}
        />
      )
    case 'skills':
      return <SkillsView {...skills} active={active} />
  }
}

interface ProfileViewProps {
  form: DocForm<ProfileDoc>
  active: boolean
  section: string | null
  query?: string
}

export function ProfileView({ form, active, section, query }: ProfileViewProps) {
  const { loaded, load, view, draft, original, version, setDraft, loadError } = form

  useEffect(() => {
    if (active && !loaded) void load()
  }, [active, loaded, load])

  const pendingFocus = useRef<string | null>(null)
  const current = profileSection(section, SECTION_ITEMS.map((item) => item.slug))
  const item = SECTION_ITEMS.find((candidate) => candidate.slug === current)!
  const dirty = useMemo(
    () => new Set(draft && original ? SECTION_ITEMS.filter((entry) => sectionDirty(entry.body, draft, original)).map((entry) => entry.slug) : []),
    [draft, original],
  )

  useEffect(() => {
    if (!pendingFocus.current || !draft) return
    focusField(pendingFocus.current)
    pendingFocus.current = null
  }, [current, draft])

  const pick = (link: NeededLink) => {
    if (link.focusId && link.section === current) focusField(link.focusId)
    else pendingFocus.current = link.focusId
  }

  const facts = useProfileFacts(active, active && current === FACTS_SLUG)
  const skills = useProfileSkills(active)
  const proposed: ProposedCounts = {
    [FACTS_SLUG]: facts.facts.filter((fact) => fact.status === 'proposed').length,
    [SKILLS_SLUG]: skills.skills.filter((skill) => skill.status === 'proposed').length,
  }
  const refreshFacts = facts.refresh
  const refreshSkills = skills.refresh
  const imported = useCallback(() => {
    void load()
    void refreshFacts()
    void refreshSkills()
  }, [load, refreshFacts, refreshSkills])
  const pending = usePendingImport(active, imported)
  const { dirty: formDirty } = form
  const profileSaved = useCallback(() => {
    if (!formDirty) void load()
  }, [formDirty, load])

  return (
    <>
    <PendingImportModal pending={pending} />
    <div className="space-y-4 animate-in fade-in duration-500" inert={pending !== null}>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Your career ground truth. Every skill reads this first, and your agent writes CVs and applications from it.
      </p>

      {loadError && <LoadError message={loadError} onRetry={() => void load()} />}

      {!view || !draft ? (!loadError && <LoadSkeleton />) : (
        <div className="space-y-4">
          <OnboardingBanner page="profile" active={active} refreshKey={view.revision} />
          <StillNeeded missing={view.missing_fields} onPick={pick} />
          <div className="flex flex-col gap-6 lg:flex-row">
            <SectionNav groups={PROFILE_SECTIONS} active={current} proposed={proposed} dirty={dirty} />
            <SectionPills groups={PROFILE_SECTIONS} active={current} proposed={proposed} dirty={dirty} />
            <div id={PROFILE_FORM_ID} className="min-w-0 flex-1 space-y-4">
              <SectionContent body={item.body} draft={draft} onChange={setDraft} facts={facts} skills={skills} onProfileSaved={profileSaved} version={version}
                active={active} experience={view.fields.experience} query={query} />
              {item.body.kind === 'fields' && (
                <SaveBar {...form} onSave={() => void form.save()} onDiscard={() => void load()} />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
    </>
  )
}
