import { ArrowRightIcon } from 'lucide-react'
import { ContactStatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/ui/badge'
import { stamp } from '@/lib/format'
import { contactChannelLabel, contactEventLabel, contactSourceLabel } from '@/lib/network'
import type { ContactEvent } from '@/lib/types'

function StatusMove({ event }: { event: ContactEvent }) {
  if (event.to_status === null) return null
  return (
    <span className="flex flex-wrap items-center gap-1.5" aria-label="Status Change">
      {event.from_status !== null && (
        <>
          <ContactStatusBadge status={event.from_status} />
          <ArrowRightIcon className="size-3 text-muted-foreground" aria-hidden />
        </>
      )}
      <ContactStatusBadge status={event.to_status} />
    </span>
  )
}

export function ContactTimeline({ events }: { events: ContactEvent[] }) {
  if (events.length === 0) return <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
  return (
    <ol className="space-y-4 border-l pl-4" aria-label="Timeline">
      {events.map((event) => (
        <li key={event.id} className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium">{contactEventLabel(event.kind)}</span>
            <Badge variant="outline" className="h-4 px-1.5 text-[10px]">{contactSourceLabel(event.source)}</Badge>
            {event.channel && <span className="text-xs text-muted-foreground">via {contactChannelLabel(event.channel)}</span>}
            <StatusMove event={event} />
          </div>
          {event.body && <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{event.body}</p>}
          <p className="text-xs text-muted-foreground"><time dateTime={event.occurred_at}>{stamp(event.occurred_at)}</time></p>
        </li>
      ))}
    </ol>
  )
}
