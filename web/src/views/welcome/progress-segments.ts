import { WIZARD_STEPS } from '../../lib/wizard'

export const RAISED_SEGMENT = '-translate-y-1'

export const WIZARD_CARET = [
  'caret-transparent',
  '[&_input]:[caret-color:auto]',
  '[&_textarea]:[caret-color:auto]',
  '[&_select]:[caret-color:auto]',
  '[&_[contenteditable]]:[caret-color:auto]',
].join(' ')

export type SegmentState = 'finished' | 'current' | 'upcoming'

export interface ProgressSegment {
  name: string
  index: number
  state: SegmentState
  className: string
}

const stateOf = (index: number, step: number): SegmentState =>
  index < step ? 'finished' : index === step ? 'current' : 'upcoming'

export function progressSegments(step: number, skipped: readonly number[]): ProgressSegment[] {
  return WIZARD_STEPS.flatMap((name, index) => {
    if (skipped.includes(index)) return []
    const state = stateOf(index, step)
    const className = [
      'block h-0.5 w-14 rounded-full transition-all duration-500',
      state === 'upcoming' ? 'bg-muted-foreground/30' : 'bg-foreground',
      ...(state === 'current' ? [RAISED_SEGMENT] : []),
    ].join(' ')
    return [{ name, index, state, className }]
  })
}
