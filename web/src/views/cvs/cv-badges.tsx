import { Badge } from '@/components/ui/badge'
import { type CvSummary, cvKindLabel } from '@/lib/cvs'
import { day } from '@/lib/format'

export function KindBadges({ cv }: { cv: CvSummary }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      {cv.is_base && <Badge>Base</Badge>}
      {cv.edited_by && <Badge variant="outline">Edited</Badge>}
      <Badge variant={cv.kind === 'current' ? 'default' : 'secondary'}>{cvKindLabel(cv.kind)}</Badge>
    </span>
  )
}

/** A tailored CV's approval: Approved with its date, Awaiting Your Approval while it must be approved, else nothing. */
export function ApprovalBadge({ approvedAt, required }: { approvedAt: string | null; required: boolean }) {
  if (approvedAt) return <Badge variant="secondary">Approved {day(approvedAt)}</Badge>
  if (required) return <Badge variant="outline" className="border-amber-500 text-amber-700 dark:text-amber-400">Awaiting Your Approval</Badge>
  return null
}
