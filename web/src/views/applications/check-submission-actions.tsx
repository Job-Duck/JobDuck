import { CheckIcon, RotateCcwIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface CheckSubmissionActionsProps {
  busy: boolean
  onMarkApplied: () => void
  onNotSubmitted: () => void
  className?: string
}

const stop = (event: { stopPropagation: () => void }) => event.stopPropagation()

export function CheckSubmissionActions({ busy, onMarkApplied, onNotSubmitted, className }: CheckSubmissionActionsProps) {
  return (
    <div className={cn('relative flex flex-wrap gap-2', className)} onClick={stop} onPointerDown={stop} onKeyDown={stop}>
      <Button type="button" size="xs" disabled={busy} onClick={onMarkApplied}>
        <CheckIcon data-icon="inline-start" />
        Mark Applied
      </Button>
      <Button type="button" variant="outline" size="xs" disabled={busy} onClick={onNotSubmitted}>
        <RotateCcwIcon data-icon="inline-start" />
        Not Submitted
      </Button>
    </div>
  )
}
