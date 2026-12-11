import { useRef, useState } from 'react'
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { GanCard, GanCardContent, GanCardDescription, GanCardHeader, GanCardTitle } from '@/components/composed/gan-card'
import { SegmentedToggle } from '@/components/fields/segmented-toggle'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  type OrderRule, keywordsFromText, keywordsText, moveSection, newOrderRule, ORDER_MODE_CHOICES, orderModeOf, orderRulesOf,
  PAGE_CHOICES, SECTION_LABELS, sectionOrderOf,
} from '@/lib/cv-tailoring'
import { type Draft, type SettingsGroup, fieldId, visibleFields } from '@/lib/forms'
import { getPath, setPath } from '@/lib/paths'
import type { CvSection } from '../../../../src/engine/permissions/modes'

interface CardProps {
  formName: string
  group: SettingsGroup
  draft: Draft
  onChange: (draft: Draft) => void
}

function SectionOrderList({ id, label, order, onChange }: { id: string; label: string; order: CvSection[]; onChange: (order: CvSection[]) => void }) {
  return (
    <ol id={id} aria-label={label} className="space-y-1.5">
      {order.map((section, index) => (
        <li key={section} className="flex items-center gap-3 rounded-lg border px-3 py-1.5">
          <span className="w-4 text-xs tabular-nums text-muted-foreground">{index + 1}</span>
          <span className="flex-1 text-sm">{SECTION_LABELS[section]}</span>
          <Button
            type="button" variant="ghost" size="icon-sm" aria-label={`Move ${SECTION_LABELS[section]} Up`}
            disabled={index === 0} onClick={() => onChange(moveSection(order, index, -1))}
          >
            <ArrowUpIcon />
          </Button>
          <Button
            type="button" variant="ghost" size="icon-sm" aria-label={`Move ${SECTION_LABELS[section]} Down`}
            disabled={index === order.length - 1} onClick={() => onChange(moveSection(order, index, 1))}
          >
            <ArrowDownIcon />
          </Button>
        </li>
      ))}
    </ol>
  )
}

function RuleEditor({ id, number, rule, onChange, onRemove }: {
  id: string
  number: number
  rule: OrderRule
  onChange: (rule: OrderRule) => void
  onRemove: () => void
}) {
  const [keywords, setKeywords] = useState(() => keywordsText(rule.title_keywords))
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">Rule {number}</span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove Rule ${number}`} onClick={onRemove}>
          <Trash2Icon />
        </Button>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-keywords`}>Title Keywords</Label>
        <Input
          id={`${id}-keywords`}
          placeholder="scientist, research"
          value={keywords}
          onChange={(event) => {
            setKeywords(event.target.value)
            onChange({ ...rule, title_keywords: keywordsFromText(event.target.value) })
          }}
        />
        <p className="text-xs text-muted-foreground">Comma-separated. A posting whose title contains any of them, in any case, uses this order.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-order`}>Order</Label>
        <SectionOrderList id={`${id}-order`} label={`Rule ${number} Order`} order={rule.order} onChange={(order) => onChange({ ...rule, order })} />
      </div>
    </div>
  )
}

function OrderRulesEditor({ id, rules, onChange }: { id: string; rules: OrderRule[]; onChange: (rules: OrderRule[]) => void }) {
  const nextKey = useRef(rules.length)
  const [keys, setKeys] = useState(() => rules.map((_, index) => index))
  const add = () => {
    setKeys([...keys, nextKey.current++])
    onChange([...rules, newOrderRule()])
  }
  const remove = (index: number) => {
    setKeys(keys.filter((_, i) => i !== index))
    onChange(rules.filter((_, i) => i !== index))
  }
  return (
    <div id={id} className="space-y-3">
      {rules.length === 0 && <p className="text-sm text-muted-foreground">No rules yet: every CV uses the default order.</p>}
      {rules.map((rule, index) => (
        <RuleEditor
          key={keys[index] ?? index}
          id={`${id}-${keys[index] ?? index}`}
          number={index + 1}
          rule={rule}
          onChange={(next) => onChange(rules.map((current, i) => (i === index ? next : current)))}
          onRemove={() => remove(index)}
        />
      ))}
      <Button type="button" variant="outline" size="sm" onClick={add}>
        <PlusIcon />
        Add Rule
      </Button>
    </div>
  )
}

export function CvTailoringCard({ formName, group, draft, onChange }: CardProps) {
  const set = (key: string, value: unknown) => onChange(setPath(draft, key, value))
  const fields = visibleFields(group, draft)
  const control = (key: string) => {
    const value = getPath(draft, key)
    const id = fieldId(formName, { key, label: '' })
    switch (key) {
      case 'cv.page_limit':
        return <SegmentedToggle id={id} label="Max Pages" options={PAGE_CHOICES} value={String(value ?? '')} onChange={(pages) => set(key, Number(pages))} />
      case 'cv.section_order_mode':
        return (
          <div className="space-y-1.5">
            <SegmentedToggle id={id} label="Section Order" options={ORDER_MODE_CHOICES} value={orderModeOf(value)} onChange={(mode) => set(key, mode)} />
            <p className="text-xs text-muted-foreground">
              {orderModeOf(value) === 'agent'
                ? 'The agent picks the order for each posting and names its reason in the CV label.'
                : 'The first rule whose keywords match the posting title sets the order; otherwise the Default Order applies.'}
            </p>
          </div>
        )
      case 'cv.section_order':
        return <SectionOrderList id={id} label="Default Order" order={sectionOrderOf(value)} onChange={(order) => set(key, order)} />
      case 'cv.order_rules':
        return <OrderRulesEditor id={id} rules={orderRulesOf(value)} onChange={(rules) => set(key, rules)} />
      default:
        return null
    }
  }
  return (
    <GanCard variant="static">
      <GanCardHeader>
        <GanCardTitle><h2>{group.title}</h2></GanCardTitle>
        {group.help && <GanCardDescription>{group.help}</GanCardDescription>}
      </GanCardHeader>
      <GanCardContent className="space-y-6">
        {fields.map((field) => (
          <div key={field.key} className="max-w-xl space-y-2">
            <Label htmlFor={fieldId(formName, field)}>{field.label}</Label>
            {control(field.key)}
          </div>
        ))}
      </GanCardContent>
    </GanCard>
  )
}
