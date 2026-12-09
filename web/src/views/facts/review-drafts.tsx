import { useMemo, useState } from 'react'
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import { restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ClipboardListIcon, GripVerticalIcon, PencilIcon, SaveIcon, Trash2Icon, XIcon } from 'lucide-react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { useFlash } from '@/hooks/use-flash'
import { draftsHref } from '@/lib/agent-chat'
import { deleteJSON, errorMessage, isConflict, patchJSON, postJSON } from '@/lib/api'
import {
  SOURCE_LABELS, STATUS_LABELS, type FactDraft, type FactDraftSet, ageText, draftPath, draftSetPath, selectedCount, targetLabel,
} from '@/lib/fact-drafts'
import type { ProfileFact } from '@/lib/types'
import { cn } from '@/lib/utils'
import { sameList, tagsOf, tagsText } from '@/lib/fact-tags'
import { FactBody, FactEditor, type FactEdit } from '@/views/facts/fact-row'

export const CLOSED_ELSEWHERE = 'This draft set was closed somewhere else, so it was reloaded.'

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

const INSTRUCTIONS = {
  draggable:
    'To move this draft, press Space or Enter, use the up and down arrow keys, then press Space or Enter again to drop it or Escape to cancel.',
}

const editOf = (draft: FactDraft): FactEdit => ({
  project: draft.project,
  action: draft.action,
  outcome: draft.outcome ?? '',
  metrics: draft.metrics ?? '',
  skills: tagsText(draft.skills),
  tools: tagsText(draft.tools),
  openedAt: '',
})

export function draftChanges(draft: FactDraft, edit: FactEdit): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  if (edit.project !== undefined && edit.project.trim() !== draft.project) body.project = edit.project
  if (edit.action.trim() !== draft.action) body.action = edit.action
  if ((edit.outcome.trim() || null) !== draft.outcome) body.outcome = edit.outcome.trim() || null
  if ((edit.metrics.trim() || null) !== draft.metrics) body.metrics = edit.metrics.trim() || null
  const skills = tagsOf(edit.skills)
  if (!sameList(skills, draft.skills)) body.skills = skills
  const tools = tagsOf(edit.tools)
  if (!sameList(tools, draft.tools)) body.tools = tools
  return body
}

interface DraftRowProps {
  draft: FactDraft
  index: number
  readOnly: boolean
  busy: boolean
  onPatch: (body: Record<string, unknown>) => Promise<boolean>
  onRemove: () => void
}

function DraftRow({ draft, index, readOnly, busy, onPatch, onRemove }: DraftRowProps) {
  const [edit, setEdit] = useState<FactEdit | null>(null)
  const [saving, setSaving] = useState(false)
  const id = `draft-${draft.id}`
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: draft.id,
    disabled: readOnly || edit !== null,
  })

  const save = async () => {
    if (!edit) return
    const body = draftChanges(draft, edit)
    if (Object.keys(body).length === 0) return setEdit(null)
    setSaving(true)
    if (await onPatch(body)) setEdit(null)
    setSaving(false)
  }

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'flex items-start gap-2 rounded-md border bg-card px-2 py-2',
        !draft.selected && 'opacity-60',
        edit && 'bg-muted/40',
        isDragging && 'relative z-10 opacity-50',
      )}
    >
      {!readOnly && (
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          disabled={edit !== null}
          aria-label={`Move draft ${index + 1}: ${draft.action}`}
          className="mt-0.5 shrink-0 cursor-grab touch-none rounded text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
        >
          <GripVerticalIcon className="size-4" aria-hidden="true" />
        </button>
      )}
      <Checkbox
        className="mt-1"
        checked={draft.selected}
        disabled={readOnly || busy}
        aria-label={`Save draft ${index + 1} as a fact`}
        onCheckedChange={(checked) => void onPatch({ selected: checked === true })}
      />
      <div className="min-w-0 flex-1 space-y-1">
        {edit ? (
          <FactEditor id={id} draft={edit} busy={saving} onChange={setEdit} onCancel={() => setEdit(null)} onSave={() => void save()} />
        ) : (
          <>
            <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{draft.project}</p>
            <FactBody fact={draft} />
          </>
        )}
      </div>
      {!readOnly && !edit && (
        <div className="flex shrink-0 items-center gap-1">
          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Edit draft ${index + 1}`} disabled={busy} onClick={() => setEdit(editOf(draft))}>
            <PencilIcon aria-hidden="true" />
          </Button>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove draft ${index + 1}`} disabled={busy} onClick={onRemove}>
            <Trash2Icon aria-hidden="true" />
          </Button>
        </div>
      )}
    </li>
  )
}

interface ReviewDraftsProps {
  set: FactDraftSet
  onChange: (set: FactDraftSet) => void
  onReload: () => Promise<void>
  onCommitted: (facts: ProfileFact[]) => void
  onClose: () => void
}

export function ReviewDrafts({ set, onChange, onReload, onCommitted, onClose }: ReviewDraftsProps) {
  const flash = useFlash()
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const readOnly = set.status !== 'open'
  const ticked = selectedCount(set)
  const ids = useMemo(() => set.drafts.map((draft) => draft.id), [set.drafts])
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const call = async <T,>(request: () => Promise<T>, apply: (result: T) => void): Promise<boolean> => {
    setBusy(true)
    try {
      apply(await request())
      return true
    } catch (error) {
      if (isConflict(error)) {
        flash(CLOSED_ELSEWHERE, true)
        await onReload()
      } else {
        flash(errorMessage(error), true)
      }
      return false
    } finally {
      setBusy(false)
    }
  }

  const replaceDraft = (next: FactDraft) => onChange({ ...set, drafts: set.drafts.map((draft) => (draft.id === next.id ? next : draft)) })

  const patch = (draft: FactDraft) => (body: Record<string, unknown>) =>
    call(() => patchJSON<{ draft: FactDraft }>(draftPath(draft.id), body), ({ draft: next }) => replaceDraft(next))

  const remove = (draft: FactDraft) => void call(
    () => deleteJSON(draftPath(draft.id)),
    () => onChange({ ...set, drafts: set.drafts.filter((item) => item.id !== draft.id) }),
  )

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const from = ids.indexOf(Number(active.id))
    const to = ids.indexOf(Number(over.id))
    if (from === -1 || to === -1) return
    const previous = set
    const ordered = arrayMove(set.drafts, from, to)
    onChange({ ...set, drafts: ordered })
    void call(
      () => postJSON<{ set: FactDraftSet }>(`${draftSetPath(set.id)}/reorder`, { ids: ordered.map((draft) => draft.id) }),
      ({ set: next }) => onChange(next),
    ).then((saved) => { if (!saved) onChange(previous) })
  }

  const commit = () => void call(
    () => postJSON<{ set: FactDraftSet; facts: ProfileFact[] }>(`${draftSetPath(set.id)}/commit`),
    ({ set: next, facts }) => {
      onChange(next)
      flash(`Saved ${plural(facts.length, 'fact', 'facts')} for ${set.title} at ${set.company}`)
      onCommitted(facts)
    },
  )

  const discard = () => void call(
    () => postJSON<{ set: FactDraftSet }>(`${draftSetPath(set.id)}/discard`),
    ({ set: next }) => {
      onChange(next)
      setConfirming(false)
      flash('Drafts discarded')
      onClose()
    },
  )

  const name = (id: string | number | undefined) => set.drafts.find((draft) => draft.id === id)?.action ?? 'draft'
  const position = (id: string | number) => ids.indexOf(Number(id)) + 1

  return (
    <Card className="shadow-sm" aria-labelledby="review-drafts-title">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ClipboardListIcon className="size-4 text-primary" aria-hidden="true" />
          <h2 id="review-drafts-title">Review Drafts: {set.title} At {set.company}</h2>
        </CardTitle>
        <CardDescription>
          {targetLabel(set.target)} · {plural(set.drafts.length, 'draft', 'drafts')} · {SOURCE_LABELS[set.source]}
          {' · '}{ageText(set.created_at)}
          {set.note && <span className="block pt-1">Note: {set.note}</span>}
        </CardDescription>
        <CardAction>
          <Button type="button" variant="ghost" size="icon-sm" aria-label="Close Review Drafts" onClick={onClose}>
            <XIcon aria-hidden="true" />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-2">
        {readOnly ? (
          <p role="status" className="text-sm text-muted-foreground">
            <Badge variant="secondary" className="mr-1.5">{STATUS_LABELS[set.status]}</Badge>
            This set is closed and can no longer change.
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">
            Tick the drafts to keep, edit their wording, drag to reorder and remove the rest. They become facts in this order.
          </p>
        )}
        {set.drafts.length === 0 ? (
          <p className="rounded-md border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No drafts in this set.</p>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragEnd={onDragEnd}
            accessibility={{
              screenReaderInstructions: INSTRUCTIONS,
              announcements: {
                onDragStart: ({ active }) => `Picked up draft ${position(active.id)} of ${ids.length}: ${name(active.id)}.`,
                onDragOver: ({ active, over }) => (over ? `${name(active.id)} is at position ${position(over.id)} of ${ids.length}.` : undefined),
                onDragEnd: ({ active, over }) => (over ? `${name(active.id)} dropped at position ${position(over.id)} of ${ids.length}.` : `${name(active.id)} dropped.`),
                onDragCancel: ({ active }) => `Moving ${name(active.id)} was cancelled.`,
              },
            }}
          >
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              <ol aria-label="Drafts" className="space-y-1.5">
                {set.drafts.map((draft, index) => (
                  <DraftRow
                    key={draft.id}
                    draft={draft}
                    index={index}
                    readOnly={readOnly}
                    busy={busy}
                    onPatch={patch(draft)}
                    onRemove={() => remove(draft)}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
      </CardContent>
      {!readOnly && (
        <CardFooter className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirming(true)}>
            Discard
          </Button>
          <Button type="button" size="sm" disabled={busy || ticked === 0} onClick={commit}>
            <SaveIcon data-icon="inline-start" aria-hidden="true" />
            Save {ticked} As {ticked === 1 ? 'Fact' : 'Facts'}
          </Button>
        </CardFooter>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard These Drafts?</AlertDialogTitle>
            <AlertDialogDescription>
              The set closes and none of its {plural(set.drafts.length, 'draft', 'drafts')} becomes a fact. Your agent can draft the role again.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" disabled={busy} onClick={discard}>Discard</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}

export function OpenDrafts({ sets, currentId }: { sets: FactDraftSet[]; currentId: number | null }) {
  if (sets.length === 0) return null
  return (
    <section aria-labelledby="open-drafts-title" className="space-y-2 rounded-lg border p-3">
      <h2 id="open-drafts-title" className="text-sm font-medium">Open Drafts</h2>
      <ul className="space-y-1.5">
        {sets.map((set) => (
          <li key={set.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="min-w-0">
              <span className="font-medium">{set.title} At {set.company}</span>
              <span className="text-muted-foreground">
                {' · '}{targetLabel(set.target)} · {plural(set.drafts.length, 'draft', 'drafts')} · {ageText(set.created_at)}
              </span>
              {set.source === 'agent' && <Badge variant="outline" className="ml-1.5">From Your Agent</Badge>}
            </span>
            <Button
              variant={set.id === currentId ? 'secondary' : 'outline'}
              size="xs"
              render={<a href={draftsHref(set.id)} aria-current={set.id === currentId ? 'true' : undefined} />}
              nativeButton={false}
            >
              Review
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
