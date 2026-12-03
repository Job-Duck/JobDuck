import { Badge } from '@/components/ui/badge'
import { statusLabel } from '@/lib/format'
import { cn } from '@/lib/utils'

const POSITIVE_TONE = 'border-green-600/40 text-green-700 dark:text-green-400'
const NEGATIVE_TONE = 'border-destructive/40 text-destructive'

const TONES: Record<string, string> = {
  saved: 'text-muted-foreground',
  pending: 'border-amber-500/40 text-amber-700 dark:text-amber-400',
  applied: 'border-blue-500/40 text-blue-600 dark:text-blue-400',
  interviewing: 'border-violet-500/40 text-violet-600 dark:text-violet-400',
  offered: POSITIVE_TONE,
  accepted: POSITIVE_TONE,
  deny_by_employer: NEGATIVE_TONE,
  deny_by_candidate: NEGATIVE_TONE,
  no_response: NEGATIVE_TONE,
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant="outline" className={cn('capitalize', TONES[status])}>{statusLabel(status)}</Badge>
}
