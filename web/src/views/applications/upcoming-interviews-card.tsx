import { CalendarClockIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { CARD_FOLD_KEYS } from '@/lib/card-folds'
import { bareName, nameLine } from '@/lib/display-name'
import { stageTypeLabel } from '@/lib/stages'
import type { UpcomingInterview } from '@/lib/types'
import { UPCOMING_INTERVIEWS_TITLE, WHEN_BADGES, interviewTime, isSoon, upcomingSummary } from '@/lib/upcoming-interviews'
import { cn } from '@/lib/utils'
import { FoldableCard } from '@/views/applications/foldable-card'

interface UpcomingInterviewsCardProps {
  interviews: UpcomingInterview[]
  onOpen: (applicationId: number) => void
}

function InterviewRow({ interview, onOpen }: { interview: UpcomingInterview; onOpen: (applicationId: number) => void }) {
  const soon = isSoon(interview)
  const name = bareName(interview.application.company, interview.application.title)
  const { day, time } = interviewTime(interview.scheduled_at)
  return (
    <li>
      <button
        type="button"
        aria-label={`Open ${nameLine(name)}`}
        onClick={() => onOpen(interview.application.id)}
        className={cn(
          'flex w-full flex-col gap-1 rounded-lg px-3 py-2 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:flex-row sm:items-center sm:gap-4',
          soon && 'bg-primary/5 ring-1 ring-primary/30 hover:bg-primary/10',
        )}
      >
        <time dateTime={interview.scheduled_at} className="flex shrink-0 items-center gap-2 tabular-nums sm:w-56">
          {interview.when !== 'later' && <Badge>{WHEN_BADGES[interview.when]}</Badge>}
          <span className={cn('text-sm', soon ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{day}</span>
          {time && <span className={cn('text-sm', soon ? 'font-semibold text-foreground' : 'text-muted-foreground')}>{time}</span>}
        </time>
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
          <span className={cn('truncate', soon ? 'font-semibold' : 'font-medium')}>{name.company}</span>
          <span className="min-w-0 truncate text-sm text-muted-foreground">{name.title}</span>
        </span>
        <Badge variant="outline" className="shrink-0">{stageTypeLabel(interview.stage_type)}</Badge>
      </button>
    </li>
  )
}

export function UpcomingInterviewsCard({ interviews, onOpen }: UpcomingInterviewsCardProps) {
  if (interviews.length === 0) return null
  return (
    <FoldableCard
      foldKey={CARD_FOLD_KEYS.upcomingInterviews}
      icon={CalendarClockIcon}
      title={`${UPCOMING_INTERVIEWS_TITLE} (${interviews.length})`}
      summary={upcomingSummary(interviews)}
    >
      <ul className="flex flex-col gap-1">
        {interviews.map((interview) => <InterviewRow key={interview.id} interview={interview} onOpen={onOpen} />)}
      </ul>
    </FoldableCard>
  )
}
