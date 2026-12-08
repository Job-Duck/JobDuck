import { describe, expect, test } from 'bun:test'
import { WIZARD_STEPS } from '../web/src/lib/wizard'
import { progressSegments, RAISED_SEGMENT, WIZARD_CARET } from '../web/src/views/welcome/progress-segments'

const raised = (className: string) => className.split(/\s+/).includes(RAISED_SEGMENT)

describe('wizard progress bar', () => {
  test('only the current step is raised, on every step', () => {
    WIZARD_STEPS.forEach((_, step) => {
      const segments = progressSegments(step, [])
      expect(segments.filter((segment) => raised(segment.className)).map((segment) => segment.index)).toEqual([step])
    })
  })

  test('finished and current are dark and wide, upcoming light and narrow', () => {
    const segments = progressSegments(2, [])
    expect(segments.map((segment) => segment.state)).toEqual(['finished', 'finished', 'current', 'upcoming', 'upcoming', 'upcoming', 'upcoming'])
    for (const segment of segments) {
      const dark = segment.state !== 'upcoming'
      expect(segment.className.includes('bg-foreground')).toBe(dark)
      expect(segment.className.includes(dark ? 'w-14' : 'w-10')).toBe(true)
    }
  })

  test('every segment has the same height', () => {
    for (const segment of progressSegments(3, [])) expect(segment.className).toContain('h-0.5')
  })

  test('a skipped step has no segment and one segment stays raised', () => {
    const skipped = WIZARD_STEPS.indexOf('Application Form')
    const segments = progressSegments(skipped + 1, [skipped])
    expect(segments.map((segment) => segment.index)).not.toContain(skipped)
    expect(segments.filter((segment) => raised(segment.className))).toHaveLength(1)
  })
})

describe('wizard caret', () => {
  test('hides the caret on the root and restores it in editable fields', () => {
    const classes = WIZARD_CARET.split(/\s+/)
    expect(classes).toContain('caret-transparent')
    for (const field of ['input', 'textarea', 'select', '[contenteditable]']) expect(classes).toContain(`[&_${field}]:[caret-color:auto]`)
  })
})
