import { type KeyboardEvent, useLayoutEffect, useRef } from 'react'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

interface InlineTextProps {
  value: string
  onChange: (value: string) => void
  label: string
  placeholder?: string
  /** Long text keeps its line breaks; short text stays on one line and Enter does nothing. */
  multiline?: boolean
  className?: string
}

const oneLine = (text: string) => text.replace(/[\r\n]+/g, ' ')

/**
 * Text edited in place on the CV sheet, in the sheet's own font and size: an auto-growing textarea with only a faint
 * outline on hover and focus, so the sheet keeps its layout while it is edited.
 */
export function InlineText({ value, onChange, label, placeholder, multiline = false, className }: InlineTextProps) {
  const field = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const node = field.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight}px`
  }, [value])

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!multiline && event.key === 'Enter') event.preventDefault()
  }

  return (
    <Textarea
      ref={field}
      rows={1}
      value={value}
      aria-label={label}
      placeholder={placeholder ?? label}
      onKeyDown={onKeyDown}
      onChange={(event) => onChange(multiline ? event.target.value : oneLine(event.target.value))}
      className={cn(
        'min-h-0 resize-none overflow-hidden rounded-sm border-dashed border-transparent bg-transparent p-0 px-0.5 -mx-0.5',
        'leading-[inherit] font-[inherit] text-[length:inherit] text-inherit md:text-[length:inherit] dark:bg-transparent',
        'placeholder:text-neutral-400 hover:border-neutral-300 focus-visible:border-blue-400 focus-visible:ring-2 focus-visible:ring-blue-200',
        className,
      )}
    />
  )
}
