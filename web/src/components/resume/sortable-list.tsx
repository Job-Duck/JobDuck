import { type ReactNode, createElement } from 'react'
import {
  DndContext, type DragEndEvent, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors,
} from '@dnd-kit/core'
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ChevronDownIcon, ChevronUpIcon, GripVerticalIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const DRAG_START_DISTANCE_PX = 4

interface SortableListProps {
  ids: string[]
  onMove: (from: number, to: number) => void
  children: ReactNode
}

/** One reorderable list: items drag by their handle with the pointer, or with Space and the arrow keys on the handle. */
export function SortableList({ ids, onMove, children }: SortableListProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: DRAG_START_DISTANCE_PX } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    onMove(ids.indexOf(String(active.id)), ids.indexOf(String(over.id)))
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      onDragEnd={onDragEnd}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>{children}</SortableContext>
    </DndContext>
  )
}

export const EDIT_CONTROL_CLASS = 'size-4 rounded-sm text-neutral-400 hover:bg-neutral-100 hover:text-neutral-900 [&_svg:not([class*=size-])]:size-3'

interface SortableItemProps {
  id: string
  index: number
  count: number
  /** What the item is, for the controls' accessible names, e.g. "section Education". */
  label: string
  onMove: (from: number, to: number) => void
  as?: 'div' | 'li'
  className?: string
  /** Where the controls sit in the sheet's margin, beside the item. */
  controlsClassName: string
  /** Lays the controls out in a row instead of a column. */
  row?: boolean
  extraControls?: ReactNode
  /** Marks the item as a block of the CV sheet's page layout, from `cvBlock`. */
  block?: Record<string, string>
  children: ReactNode
}

/** An item of a SortableList with its drag handle and the up and down buttons that move it without dragging; none of them print. */
export function SortableItem({
  id, index, count, label, onMove, as = 'div', className, controlsClassName, row = false, extraControls, block, children,
}: SortableItemProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id })
  const controls = (
    <div className={cn('absolute top-0 z-10 flex print:hidden', row ? 'flex-row' : 'flex-col', controlsClassName)}>
      <Button
        ref={setActivatorNodeRef}
        type="button"
        variant="ghost"
        size="icon-xs"
        className={cn(EDIT_CONTROL_CLASS, 'cursor-grab touch-none active:cursor-grabbing')}
        aria-label={`Drag ${label}`}
        {...attributes}
        {...listeners}
      >
        <GripVerticalIcon />
      </Button>
      <Button
        type="button" variant="ghost" size="icon-xs" className={EDIT_CONTROL_CLASS} aria-label={`Move ${label} up`}
        disabled={index === 0} onClick={() => onMove(index, index - 1)}
      >
        <ChevronUpIcon />
      </Button>
      <Button
        type="button" variant="ghost" size="icon-xs" className={EDIT_CONTROL_CLASS} aria-label={`Move ${label} down`}
        disabled={index === count - 1} onClick={() => onMove(index, index + 1)}
      >
        <ChevronDownIcon />
      </Button>
      {extraControls}
    </div>
  )
  return createElement(as, {
    ...block,
    ref: setNodeRef,
    style: { transform: CSS.Translate.toString(transform), transition },
    className: cn('relative', isDragging && 'z-20 rounded-sm bg-white shadow-sm ring-1 ring-blue-200', className),
  }, controls, children)
}
