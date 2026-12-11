import { useEffect, useState } from 'react'
import { AlertCircleIcon, CheckCircle2Icon, ChevronRightIcon, MessageSquareTextIcon } from 'lucide-react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useFlash } from '@/hooks/use-flash'
import { APPLICATIONS_FETCH_LIMIT, applicationsPath, errorMessage, fetchJSON, postJSON } from '@/lib/api'
import { CARD_FOLD_KEYS, groupCountLabel, pendingFoldTitle, showMoreGroupsLabel, visibleGroups } from '@/lib/card-folds'
import { applicationName } from '@/lib/display-name'
import {
  ANSWER_ONCE, ANSWERED_NOTE, type CompanyLine, CONFIRMED_ACTIONS, PENDING_ACTION_LABELS, RESOLVE_PENDING_PATH, WAITING_TITLE,
  answerKeyLabel, applicationCount, companiesPreview, confirmCopy, groupNeedsAnswer, pendingGroupId, resolvedMessage,
} from '@/lib/pending-groups'
import type { ApplicationRow, PendingGroup, ResolvePendingResult } from '@/lib/types'
import { AnswerOnceDialog } from '@/views/applications/answer-once-dialog'
import { FoldableCard } from '@/views/applications/foldable-card'
import { pendingReasonText, type PendingAction } from '../../../../src/engine/applications/pending-reasons'

interface WaitingOnYouCardProps {
  groups: PendingGroup[]
  onOpen: (id: number) => void
  onChanged: () => Promise<void>
  onAnswered: () => void
}

interface Pending {
  group: PendingGroup
  action: PendingAction
}

const groupsSignature = (groups: readonly PendingGroup[]) => groups.map((group) => group.ids.join(',')).join('|')

export function WaitingOnYouCard({ groups, onOpen, onChanged, onAnswered }: WaitingOnYouCardProps) {
  const flash = useFlash()
  const [confirming, setConfirming] = useState<Pending | null>(null)
  const [busyGroup, setBusyGroup] = useState<string | null>(null)
  const [answering, setAnswering] = useState<PendingGroup | null>(null)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [showAllGroups, setShowAllGroups] = useState(false)
  const [pendingRows, setPendingRows] = useState<{ signature: string; rows: ApplicationRow[] } | null>(null)
  const signature = groupsSignature(groups)
  const rows = pendingRows?.signature === signature ? pendingRows.rows : null
  const needRows = expanded.size > 0 && rows === null

  useEffect(() => {
    if (!needRows) return
    let current = true
    fetchJSON<ApplicationRow[]>(applicationsPath({ status: 'pending', limit: APPLICATIONS_FETCH_LIMIT }))
      .then((loaded) => { if (current) setPendingRows({ signature, rows: loaded }) }, (error: unknown) => flash(errorMessage(error), true))
    return () => { current = false }
  }, [needRows, signature, flash])

  if (groups.length === 0) return null

  const total = groups.reduce((sum, group) => sum + group.count, 0)

  const resolve = async ({ group, action }: Pending) => {
    const id = pendingGroupId(group)
    setBusyGroup(id)
    try {
      const result = await postJSON<ResolvePendingResult>(RESOLVE_PENDING_PATH, { ids: group.ids, action })
      flash(resolvedMessage(action, result.changed))
    } catch (error) {
      flash(errorMessage(error), true)
    } finally {
      setBusyGroup(null)
      setConfirming(null)
    }
    await onChanged()
  }

  const choose = (group: PendingGroup, action: PendingAction) => {
    if (CONFIRMED_ACTIONS.includes(action)) setConfirming({ group, action })
    else void resolve({ group, action })
  }

  const toggle = (id: string) => setExpanded((current) => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  const answered = async (group: PendingGroup) => {
    setAnswering(null)
    flash(`Answered: ${answerKeyLabel(group.key ?? '')}`)
    onAnswered()
    await onChanged()
  }

  const copy = confirming && confirmCopy(confirming.action, confirming.group.count)
  const shownGroups = visibleGroups(groups, showAllGroups)

  return (
    <FoldableCard
      foldKey={CARD_FOLD_KEYS.waitingOnYou}
      icon={AlertCircleIcon}
      title={pendingFoldTitle(total)}
      summary={groupCountLabel(groups.length)}
      tone="destructive"
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          {WAITING_TITLE}: {applicationCount(total)}, Grouped By What They Wait On. Clear A Whole Group At Once.
        </p>
        <ul className="flex flex-col divide-y divide-border">
          {shownGroups.visible.map((group) => {
            const id = pendingGroupId(group)
            const open = expanded.has(id)
            const ids = new Set(group.ids)
            const full = open && rows
              ? rows.filter((row) => ids.has(row.id))
                .map((row) => {
                  const name = applicationName(row)
                  return { id: row.id, line: `${name.company} — ${name.title}` }
                })
              : null
            return (
              <GroupRow
                key={id}
                group={group}
                expanded={open}
                fullList={full}
                busy={busyGroup === id}
                onToggle={() => toggle(id)}
                onOpen={onOpen}
                onAction={(action) => choose(group, action)}
                onAnswer={() => setAnswering(group)}
              />
            )
          })}
        </ul>
        {shownGroups.more > 0 && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={() => setShowAllGroups(true)}>
              {showMoreGroupsLabel(shownGroups.more)}
            </Button>
          </div>
        )}
      </div>

      <AlertDialog open={confirming !== null} onOpenChange={(open) => { if (!open && busyGroup === null) setConfirming(null) }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{copy?.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirming && <>{confirming.group.label}{confirming.group.key ? `: ${answerKeyLabel(confirming.group.key)}` : ''}. </>}
              {copy?.body}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busyGroup !== null}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant={confirming?.action === 'close' ? 'destructive' : 'default'}
              disabled={busyGroup !== null}
              onClick={() => { if (confirming) void resolve(confirming) }}
            >
              {copy?.confirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AnswerOnceDialog group={answering} onClose={() => setAnswering(null)} onAnswered={answered} />
    </FoldableCard>
  )
}

interface GroupRowProps {
  group: PendingGroup
  expanded: boolean
  fullList: CompanyLine[] | null
  busy: boolean
  onToggle: () => void
  onOpen: (id: number) => void
  onAction: (action: PendingAction) => void
  onAnswer: () => void
}

function GroupRow({ group, expanded, fullList, busy, onToggle, onOpen, onAction, onAnswer }: GroupRowProps) {
  const preview = companiesPreview(group)
  const lines = expanded ? (fullList ?? group.companies.map((line, index) => ({ id: group.ids[index]!, line }))) : preview.shown
  const needsAnswer = groupNeedsAnswer(group)
  return (
    <li className="py-2 first:pt-0 last:pb-0" data-pending-group={pendingGroupId(group)}>
      <Collapsible className="flex flex-col gap-2">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <CollapsibleTrigger className="group/pending flex min-w-0 flex-wrap items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]/pending:rotate-90" aria-hidden />
            <Badge variant="secondary">{group.label}</Badge>
            {group.key && (
              <span className="flex items-center gap-1 text-sm font-medium">
                <MessageSquareTextIcon className="size-3.5 text-muted-foreground" aria-hidden />
                {answerKeyLabel(group.key)}
              </span>
            )}
            <span className="text-sm text-muted-foreground tabular-nums">{applicationCount(group.count)}</span>
            {group.answered === true && <CheckCircle2Icon className="size-3.5 text-emerald-700 dark:text-emerald-400" aria-label={ANSWERED_NOTE} />}
          </CollapsibleTrigger>
          <div className="flex shrink-0 flex-wrap gap-2">
            {needsAnswer && (
              <Button type="button" size="sm" disabled={busy} onClick={onAnswer}>{ANSWER_ONCE}</Button>
            )}
            {group.actions.map((action) => (
              <Button
                key={action}
                type="button"
                size="sm"
                variant={action === 'ready' && group.answered === true ? 'default' : 'outline'}
                disabled={busy}
                onClick={() => onAction(action)}
              >
                {PENDING_ACTION_LABELS[action]}
              </Button>
            ))}
          </div>
        </div>
        <CollapsibleContent className="flex flex-col gap-1.5 pl-5">
          <ul className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-sm" aria-label={`Applications in ${group.label}`}>
            {lines.map((company, index) => (
              <li key={company.id} className="flex min-w-0 items-center">
                <Button type="button" variant="link" className="h-auto min-w-0 p-0 font-normal" onClick={() => onOpen(company.id)}>
                  <span className="truncate">{company.line}</span>
                </Button>
                {index < lines.length - 1 && <span className="text-muted-foreground" aria-hidden>,</span>}
              </li>
            ))}
            {(preview.more > 0 || expanded) && (
              <li>
                <Button type="button" variant="link" size="sm" className="h-auto p-0 text-muted-foreground" aria-expanded={expanded} onClick={onToggle}>
                  {expanded ? 'Show Less' : `+${preview.more} More`}
                </Button>
              </li>
            )}
          </ul>
          <p className="text-xs text-muted-foreground">{pendingReasonText(group.sample_pending_reason)}</p>
          {group.answered === true && (
            <p className="flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
              <CheckCircle2Icon className="size-3.5" aria-hidden />
              {ANSWERED_NOTE}
            </p>
          )}
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}
