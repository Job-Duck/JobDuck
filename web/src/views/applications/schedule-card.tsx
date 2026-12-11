import { AlarmClockIcon, AlertCircleIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { CARD_FOLD_KEYS } from '@/lib/card-folds'
import { NO_RUN_YET, isRunning, runCounts, runTimeLine, scheduleLine, showScheduleCard } from '@/lib/schedule'
import type { ScheduleStatus } from '@/lib/types'
import { FoldableCard } from '@/views/applications/foldable-card'

export function ScheduleCard({ status }: { status: ScheduleStatus | null }) {
  if (!showScheduleCard(status)) return null
  const run = status.last_run
  return (
    <FoldableCard foldKey={CARD_FOLD_KEYS.schedule} icon={AlarmClockIcon} title="Last Scheduled Run" summary={run ? runTimeLine(run) : NO_RUN_YET}>
      <div className="flex flex-col gap-3">
        <div>
          <Badge variant={status.settings.enabled ? 'secondary' : 'outline'}>{scheduleLine(status)}</Badge>
        </div>
        {run && !isRunning(run) && (
          <dl className="grid grid-cols-3 gap-4">
            {runCounts(run).map((count) => (
              <div key={count.label} className="flex flex-col gap-1">
                <dt className="text-xs text-muted-foreground">{count.label}</dt>
                <dd className="text-2xl font-semibold tabular-nums">{count.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {run && !isRunning(run) && run.error && (
          <p role="alert" className="flex items-start gap-2 text-sm text-destructive">
            <AlertCircleIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{run.error}</span>
          </p>
        )}
      </div>
    </FoldableCard>
  )
}
