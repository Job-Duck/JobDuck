import { useState, type ComponentType, type ReactNode } from 'react'
import { ChevronDownIcon } from 'lucide-react'
import { Card } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { type CardFoldKey, readCardOpen, saveCardOpen } from '@/lib/card-folds'
import { cn } from '@/lib/utils'

interface FoldableCardProps {
  foldKey: CardFoldKey
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  title: string
  summary: ReactNode
  tone?: 'default' | 'destructive'
  children: ReactNode
}

export function FoldableCard({ foldKey, icon: Icon, title, summary, tone = 'default', children }: FoldableCardProps) {
  const [open, setOpen] = useState(() => readCardOpen(foldKey))
  const change = (next: boolean) => {
    setOpen(next)
    saveCardOpen(foldKey, next)
  }
  const destructive = tone === 'destructive'
  const accent = destructive ? 'text-destructive' : 'text-muted-foreground'
  return (
    <Card size="sm" className={cn('shadow-sm', destructive && 'bg-destructive/5 ring-destructive/40')} data-card-fold={foldKey}>
      <Collapsible open={open} onOpenChange={change} className="flex flex-col gap-3">
        <h2 className="px-(--card-spacing)">
          <CollapsibleTrigger className="group/fold flex w-full items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Icon className={cn('size-4 shrink-0', destructive ? accent : 'text-primary')} aria-hidden />
            <span className={cn('font-heading text-sm font-medium', destructive && accent)}>{title}</span>
            <span className={cn('text-xs tabular-nums', accent)}>{summary}</span>
            <ChevronDownIcon
              className={cn('ml-auto size-4 shrink-0 transition-transform group-data-[panel-open]/fold:rotate-180', accent)}
              aria-hidden
            />
          </CollapsibleTrigger>
        </h2>
        <CollapsibleContent className="px-(--card-spacing)">{children}</CollapsibleContent>
      </Collapsible>
    </Card>
  )
}
