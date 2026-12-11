import type { DraggableAttributes, DraggableSyntheticListeners } from '@dnd-kit/core'

type Listener = NonNullable<DraggableSyntheticListeners>[string]

type HandleProps = Omit<DraggableAttributes, 'aria-pressed'> & { 'aria-pressed': undefined; [event: `on${string}`]: Listener | undefined }

export function dragHandleProps(attributes: DraggableAttributes, listeners: DraggableSyntheticListeners): HandleProps {
  return { ...attributes, ...listeners, 'aria-pressed': undefined }
}
