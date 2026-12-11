import { useCallback, useState, type FormEvent, type ReactNode } from 'react'
import { CheckIcon, ChevronRightIcon, PlusIcon, RotateCcwIcon, XIcon } from 'lucide-react'
import { SectionCard } from '@/components/composed/section-card'
import { PageTour } from '@/components/page-tour'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { patchJSON, postJSON } from '@/lib/api'
import type { Choice } from '@/lib/forms'
import {
  CATEGORY_CHOICES, countSkills, groupSkills, LEVEL_CHOICES, levelFromValue, levelValue, marketShareText, type ProfileSkill,
  sinceValid, type SkillBody, skillBody, type SkillCategory, type SkillEdit, skillEditOf, type SkillGroup, type SkillLevel,
  skillPatch, skillPath, SKILL_SINCE_FORMAT, SKILLS_PATH, UNCATEGORIZED_SKILL, yearsText,
} from '@/lib/skills'
import { AugmentSkills } from '@/views/skills/augment-skills'
import type { ProfileSkills } from '@/views/skills/use-profile-skills'

function Picker({ id, label, value, choices, onChange }: {
  id: string
  label: string
  value: string
  choices: readonly Choice[]
  onChange: (value: string) => void
}) {
  const items = choices.map(([choice, text]) => ({ value: choice, label: text }))
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>
      <Select items={items} value={value} onValueChange={(next) => { if (next) onChange(next) }}>
        <SelectTrigger id={id} size="sm" className="w-36"><SelectValue /></SelectTrigger>
        <SelectContent>
          {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

const LevelPicker = ({ id, value, onChange }: { id: string; value: SkillLevel | null; onChange: (level: SkillLevel | null) => void }) => (
  <Picker id={id} label="Level" value={levelValue(value)} choices={LEVEL_CHOICES} onChange={(next) => onChange(levelFromValue(next))} />
)

const CategoryPicker = ({ id, value, onChange }: { id: string; value: SkillCategory; onChange: (category: SkillCategory) => void }) => (
  <Picker id={id} label="Category" value={value} choices={CATEGORY_CHOICES} onChange={(next) => onChange(next as SkillCategory)} />
)

function SinceInput({ id, value, onChange }: { id: string; value: string; onChange: (since: string) => void }) {
  const invalid = !sinceValid(value)
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">First Used</Label>
      <Input
        id={id} className="w-28" placeholder="e.g. 2019-06" value={value} aria-invalid={invalid || undefined}
        title={`The year, or year and month, you first used it (${SKILL_SINCE_FORMAT})`}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

function YearsReadout({ years }: { years: number | null }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">Years</p>
      <p className="flex h-8 items-center text-sm tabular-nums" title="Counted as Settings → Applying → Years Of A Skill says">
        {yearsText(years) ?? '—'}
      </p>
    </div>
  )
}

function CategoryGroups({ groups, children }: { groups: SkillGroup[]; children: (skill: ProfileSkill) => ReactNode }) {
  return (
    <div className="space-y-4">
      {groups.map((group) => (
        <section key={group.category} className="space-y-1.5">
          <h3 className="text-sm font-medium">{group.category}</h3>
          <ul className="space-y-1.5">{group.skills.map(children)}</ul>
        </section>
      ))}
    </div>
  )
}

function ProposedRow({ skill, onDecide }: { skill: ProfileSkill; onDecide: (body: Record<string, unknown>, done: string) => void }) {
  const [level, setLevel] = useState<SkillLevel | null>(null)
  const share = marketShareText(skill)
  return (
    <li className="flex flex-wrap items-end justify-between gap-3 rounded-lg border px-3 py-2">
      <div className="min-w-0 flex-1 space-y-0.5 self-center">
        <p className="text-sm font-medium break-words">{skill.name}</p>
        {share && <p className="text-xs text-muted-foreground">{share}</p>}
      </div>
      <LevelPicker id={`skill-${skill.id}-level`} value={level} onChange={setLevel} />
      <div className="flex gap-1.5">
        <Button type="button" size="sm" onClick={() => onDecide({ status: 'accepted', level }, `${skill.name} added to your skills`)}>
          <CheckIcon />
          I Have This
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => onDecide({ status: 'rejected' }, `${skill.name} set aside`)}>
          <XIcon />
          Not Me
        </Button>
      </div>
    </li>
  )
}

function AcceptedRow({ skill, onSave }: { skill: ProfileSkill; onSave: (body: Record<string, unknown>, done: string) => void }) {
  const [edit, setEdit] = useState<SkillEdit>(skillEditOf(skill))
  const patch = skillPatch(skill, edit)
  const changed = Object.keys(patch).length > 0 && edit.name.trim() !== '' && sinceValid(edit.since)
  const id = `skill-${skill.id}`
  const save = (event: FormEvent) => {
    event.preventDefault()
    if (changed) onSave({ ...patch, expected_updated_at: skill.updated_at }, `${edit.name.trim()} saved`)
  }
  return (
    <li className="rounded-lg border px-3 py-2">
      <form onSubmit={save} className="flex flex-wrap items-end gap-3">
        <div className="min-w-40 flex-1 space-y-1">
          <Label htmlFor={`${id}-name`} className="text-xs text-muted-foreground">Name</Label>
          <Input id={`${id}-name`} value={edit.name} onChange={(event) => setEdit({ ...edit, name: event.target.value })} />
        </div>
        <CategoryPicker id={`${id}-category`} value={edit.category} onChange={(category) => setEdit({ ...edit, category })} />
        <LevelPicker id={`${id}-level`} value={edit.level} onChange={(level) => setEdit({ ...edit, level })} />
        <SinceInput id={`${id}-since`} value={edit.since} onChange={(since) => setEdit({ ...edit, since })} />
        <YearsReadout years={skill.years} />
        <div className="flex gap-1.5">
          <Button type="submit" size="sm" disabled={!changed}>Save</Button>
          <Button
            type="button" size="sm" variant="ghost"
            onClick={() => onSave({ status: 'rejected', expected_updated_at: skill.updated_at }, `${skill.name} removed from your skills`)}
          >
            Remove
          </Button>
        </div>
      </form>
    </li>
  )
}

function AddSkillForm({ onAdd }: { onAdd: (skill: SkillBody) => Promise<boolean> }) {
  const empty: SkillEdit = { name: '', category: UNCATEGORIZED_SKILL, level: null, since: '' }
  const [edit, setEdit] = useState<SkillEdit>(empty)
  const ready = edit.name.trim() !== '' && sinceValid(edit.since)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    if (await onAdd(skillBody(edit))) setEdit(empty)
  }
  return (
    <form onSubmit={(event) => void submit(event)} aria-label="Add A Skill" data-tour="skills-add" className="flex flex-wrap items-end gap-3 rounded-lg border border-dashed px-3 py-2">
      <div className="min-w-40 flex-1 space-y-1">
        <Label htmlFor="skill-new-name" className="text-xs text-muted-foreground">Skill</Label>
        <Input id="skill-new-name" placeholder="e.g. PostgreSQL" value={edit.name} onChange={(event) => setEdit({ ...edit, name: event.target.value })} />
      </div>
      <CategoryPicker id="skill-new-category" value={edit.category} onChange={(category) => setEdit({ ...edit, category })} />
      <LevelPicker id="skill-new-level" value={edit.level} onChange={(level) => setEdit({ ...edit, level })} />
      <SinceInput id="skill-new-since" value={edit.since} onChange={(since) => setEdit({ ...edit, since })} />
      <Button type="submit" size="sm" disabled={!ready}>
        <PlusIcon />
        Add Skill
      </Button>
    </form>
  )
}

function RejectedSkills({ skills, onRestore }: { skills: ProfileSkill[]; onRestore: (skill: ProfileSkill) => void }) {
  if (skills.length === 0) return null
  return (
    <Collapsible className="rounded-lg border px-3 py-2">
      <CollapsibleTrigger className="group/rejected flex w-full items-center gap-1 rounded-sm text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRightIcon aria-hidden="true" className="size-3.5 text-muted-foreground transition-transform group-data-[panel-open]/rejected:rotate-90" />
        Rejected Skills
        <Badge variant="secondary" className="ml-1 tabular-nums">{skills.length}</Badge>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-2 space-y-1.5">
          {skills.map((skill) => (
            <li key={skill.id} className="flex items-center justify-between gap-3 text-sm">
              <span className="min-w-0 break-words">
                {skill.name} <span className="text-xs text-muted-foreground">· {skill.category}</span>
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => onRestore(skill)}>
                <RotateCcwIcon />
                Restore
              </Button>
            </li>
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

export function SkillsView({ skills, loaded, mutate, refresh, active }: ProfileSkills & { active: boolean }) {
  const refreshSkills = useCallback(() => void refresh(), [refresh])
  const proposed = groupSkills(skills, 'proposed')
  const accepted = groupSkills(skills, 'accepted')
  const rejected = skills.filter((skill) => skill.status === 'rejected')

  const change = (skill: ProfileSkill) => (body: Record<string, unknown>, done: string) =>
    void mutate(() => patchJSON(skillPath(skill.id), body), done)
  const add = async (skill: SkillBody) => (await mutate(() => postJSON(SKILLS_PATH, skill), `${skill.name} added to your skills`)) === 'saved'
  const restore = (skill: ProfileSkill) => change(skill)({ status: 'proposed' }, `${skill.name} restored to proposed`)

  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-sm text-muted-foreground">
        Skills your agent found in postings for your target roles, and the skills you already claim. A tailored CV picks
        only from Your Skills, the ones that match the posting first.
      </p>

      <AugmentSkills active={active} onDone={refreshSkills} />

      <SectionCard
        title={<h2 data-tour="skills-proposed">Proposed Skills <span className="text-muted-foreground tabular-nums">{countSkills(skills, 'proposed')}</span></h2>}
        description="Mark each one you have, with a level if you like. Nothing here reaches a CV until you say I Have This."
      >
        {loaded && proposed.length === 0
          ? (
            <p className="text-sm text-muted-foreground">
              Nothing waiting. Ask your agent to augment your profile&apos;s skills: its <code className="rounded bg-muted px-1">augment</code>{' '}
              skill researches postings for your target titles and proposes the skills they ask for here.
            </p>
          )
          : <CategoryGroups groups={proposed}>{(skill) => <ProposedRow key={skill.id} skill={skill} onDecide={change(skill)} />}</CategoryGroups>}
      </SectionCard>

      <SectionCard
        title={<h2 data-tour="skills-yours">Your Skills <span className="text-muted-foreground tabular-nums">{countSkills(skills, 'accepted')}</span></h2>}
        description="Fix a name, move a skill to another category, set its level or the year you first used it, then Save. Add any skill the research missed."
      >
        <div className="space-y-4">
          {loaded && accepted.length === 0 && <p className="text-sm text-muted-foreground">No skills yet.</p>}
          <CategoryGroups groups={accepted}>
            {(skill) => <AcceptedRow key={`${skill.id}-${skill.updated_at}`} skill={skill} onSave={change(skill)} />}
          </CategoryGroups>
          <AddSkillForm onAdd={add} />
          <RejectedSkills skills={rejected} onRestore={restore} />
        </div>
      </SectionCard>

      <PageTour page="skills" active={active} ready={loaded} />
    </div>
  )
}
