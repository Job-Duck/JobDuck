import { useState } from 'react'
import { CheckIcon, ExternalLinkIcon, InboxIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { useFlash } from '@/hooks/use-flash'
import { errorMessage, markNeedsYouHandled } from '@/lib/api'
import { CARD_FOLD_KEYS } from '@/lib/card-folds'
import {
  NEEDS_YOU_MAIL_TITLE, TO_CONFIRM, gmailThreadUrl, groupHeading, groupNeedsYou, needsRoundConfirm, roundText, sortedText,
  threadCount, threadHeading,
} from '@/lib/needs-you'
import type { NeedsYouThread } from '@/lib/types'
import { FoldableCard } from '@/views/applications/foldable-card'

interface NeedsYouMailCardProps {
  threads: NeedsYouThread[]
  onOpen: (applicationId: number) => void
  onChanged: () => Promise<void>
}

interface ThreadRowProps {
  thread: NeedsYouThread
  busy: boolean
  onOpen: (applicationId: number) => void
  onDone: () => void
}

function ThreadRow({ thread, busy, onOpen, onDone }: ThreadRowProps) {
  const heading = threadHeading(thread)
  const confirm = needsRoundConfirm(thread)
  const round = roundText(thread)
  const application = thread.application
  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 flex-col gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="truncate font-medium">{heading.company}</span>
          {heading.title && <span className="min-w-0 truncate text-sm text-muted-foreground">{heading.title}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary">{thread.label}</Badge>
          {confirm && <Badge variant="destructive">{TO_CONFIRM}</Badge>}
          {round && <Badge variant="outline">{round}</Badge>}
          <time dateTime={thread.checked_at} className="tabular-nums">{sortedText(thread)}</time>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <a href={gmailThreadUrl(thread)} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Open In Gmail
          <ExternalLinkIcon data-icon="inline-end" aria-hidden />
        </a>
        {application && (
          <Button type="button" variant="outline" size="sm" onClick={() => onOpen(application.id)}>
            {confirm ? 'Add Round' : 'Open Application'}
          </Button>
        )}
        <Button type="button" size="sm" disabled={busy} onClick={onDone}>
          <CheckIcon data-icon="inline-start" aria-hidden />
          Done
        </Button>
      </div>
    </li>
  )
}

export function NeedsYouMailCard({ threads, onOpen, onChanged }: NeedsYouMailCardProps) {
  const flash = useFlash()
  const [busyThread, setBusyThread] = useState<string | null>(null)
  if (threads.length === 0) return null

  const done = async (thread: NeedsYouThread) => {
    setBusyThread(thread.thread_id)
    try {
      await markNeedsYouHandled(thread.thread_id)
      flash(`Done: ${threadHeading(thread).company}`)
    } catch (error) {
      flash(errorMessage(error), true)
    } finally {
      setBusyThread(null)
    }
    await onChanged()
  }

  return (
    <FoldableCard foldKey={CARD_FOLD_KEYS.needsYouMail} icon={InboxIcon} title={NEEDS_YOU_MAIL_TITLE} summary={threadCount(threads.length)}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">Mail Sort Kept These In Your Inbox. Reply In Gmail, Then Mark Each One Done.</p>
        {groupNeedsYou(threads).map((group) => (
          <section key={group.kind} className="flex flex-col gap-2" aria-label={group.label}>
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{groupHeading(group)}</h3>
            <ul className="flex flex-col divide-y divide-border">
              {group.threads.map((thread) => (
                <ThreadRow
                  key={thread.thread_id}
                  thread={thread}
                  busy={busyThread === thread.thread_id}
                  onOpen={onOpen}
                  onDone={() => void done(thread)}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </FoldableCard>
  )
}
