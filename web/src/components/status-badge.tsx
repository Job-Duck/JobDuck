import { Badge } from '@/components/ui/badge'
import { statusLabel } from '@/lib/format'
import { contactStatusLabel } from '@/lib/network'
import { cn } from '@/lib/utils'

const MUTED_TONE = 'text-muted-foreground'
const WAITING_TONE = 'border-amber-500/40 text-amber-700 dark:text-amber-400'
const SENT_TONE = 'border-blue-500/40 text-blue-600 dark:text-blue-400'
const PROGRESS_TONE = 'border-violet-500/40 text-violet-600 dark:text-violet-400'
const POSITIVE_TONE = 'border-green-600/40 text-green-700 dark:text-green-400'
const NEGATIVE_TONE = 'border-destructive/40 text-destructive'

const APPLICATION_TONES: Record<string, string> = {
  saved: MUTED_TONE,
  pending: WAITING_TONE,
  applied: SENT_TONE,
  interviewing: PROGRESS_TONE,
  offered: POSITIVE_TONE,
  accepted: POSITIVE_TONE,
  deny_by_employer: NEGATIVE_TONE,
  deny_by_candidate: NEGATIVE_TONE,
  no_response: NEGATIVE_TONE,
}

const CONTACT_TONES: Record<string, string> = {
  found: MUTED_TONE,
  drafted: WAITING_TONE,
  requested: SENT_TONE,
  connected: PROGRESS_TONE,
  replied: POSITIVE_TONE,
  referred: POSITIVE_TONE,
  meeting: POSITIVE_TONE,
  no_reply: NEGATIVE_TONE,
  declined: NEGATIVE_TONE,
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant="outline" className={cn('capitalize', APPLICATION_TONES[status])}>{statusLabel(status)}</Badge>
}

export function ContactStatusBadge({ status }: { status: string }) {
  return <Badge variant="outline" className={CONTACT_TONES[status]}>{contactStatusLabel(status)}</Badge>
}
