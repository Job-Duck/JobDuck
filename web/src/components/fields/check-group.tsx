import { useState } from 'react'
import { PlusIcon, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { allChecked, customCheck, customOptions, setAllChecked, toggleChecked } from '@/lib/checks'
import type { Choice } from '@/lib/forms'

export interface CustomChecks {
  addLabel: string
  placeholder: string
  normalize: (input: string) => string | null
}

interface CheckGroupProps {
  id: string
  value: string[]
  options: readonly Choice[]
  anyLabel?: string
  custom?: CustomChecks
  onChange: (next: string[]) => void
}

export function CheckGroup({ id, value, options, anyLabel, custom, onChange }: CheckGroupProps) {
  const known = options.map(([option]) => option)
  const [shown, setShown] = useState<string[]>(() => customOptions(value, known, []))
  const customs = custom ? customOptions(value, known, shown) : []
  const toggle = (option: string, on: boolean) => onChange(toggleChecked(value, known, option, on))
  const remove = (option: string) => {
    setShown(customs.filter((other) => other !== option))
    onChange(value.filter((other) => other !== option))
  }
  const add = (option: string) => {
    setShown([...customs, option])
    onChange(toggleChecked(value, known, option, true))
  }

  return (
    <div className="space-y-3">
      <div id={id} role="group" className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
        {options.map(([option, text]) => (
          <Label key={option} className="font-normal">
            <Checkbox checked={value.includes(option)} onCheckedChange={(on) => toggle(option, on)} />
            {text}
          </Label>
        ))}
        {customs.map((option) => (
          <span key={option} className="flex items-center gap-1">
            <Label className="font-normal">
              <Checkbox checked={value.includes(option)} onCheckedChange={(on) => toggle(option, on)} />
              {option}
            </Label>
            <Button type="button" variant="ghost" size="icon-xs" aria-label={`Remove ${option}`} onClick={() => remove(option)}>
              <XIcon aria-hidden="true" />
            </Button>
          </span>
        ))}
        {anyLabel && (
          <Label className="font-normal">
            <Checkbox checked={allChecked(value, known)} onCheckedChange={(on) => onChange(setAllChecked(value, known, on))} />
            {anyLabel}
          </Label>
        )}
      </div>
      {custom && <CustomEntry custom={custom} listed={[...known, ...customs]} onAdd={add} />}
    </div>
  )
}

function CustomEntry({ custom, listed, onAdd }: { custom: CustomChecks; listed: string[]; onAdd: (option: string) => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')

  const submit = () => {
    if (text.trim() === '') return
    const result = customCheck(text, listed, custom.normalize, custom.placeholder)
    if ('error' in result) {
      setError(result.error)
      return
    }
    onAdd(result.value)
    setText('')
    setError('')
  }

  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Input
          value={text}
          autoComplete="off"
          aria-label={custom.addLabel}
          aria-invalid={error !== '' || undefined}
          placeholder={custom.placeholder}
          className="max-w-xs"
          onChange={(event) => {
            setText(event.target.value)
            setError('')
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              submit()
            }
          }}
        />
        <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5" onClick={submit}>
          <PlusIcon data-icon="inline-start" aria-hidden="true" />
          {custom.addLabel}
        </Button>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}
