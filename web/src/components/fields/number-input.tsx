import { useState } from 'react'
import { Input } from '@/components/ui/input'
import { numberText, parseNumberText } from '@/lib/number-input'

interface NumberInputProps {
  id: string
  value: unknown
  onChange: (next: number | undefined) => void
  min?: number
  max?: number
  step?: number
  placeholder?: string
}

export function NumberInput({ id, value, onChange, min = 0, max = Infinity, step = 1, placeholder }: NumberInputProps) {
  const [text, setText] = useState(() => numberText(value))
  return (
    <Input
      id={id}
      type="number"
      inputMode="decimal"
      min={min}
      max={Number.isFinite(max) ? max : undefined}
      step={step}
      placeholder={placeholder}
      value={text}
      onChange={(event) => {
        setText(event.target.value)
        onChange(parseNumberText(event.target.value, min, max))
      }}
    />
  )
}
