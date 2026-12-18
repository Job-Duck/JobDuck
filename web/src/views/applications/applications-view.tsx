import { type ReactNode, useCallback, useEffect, useState } from 'react'
import {
  AlertCircleIcon, ClipboardListIcon, EyeIcon, EyeOffIcon, KanbanIcon, ListIcon, PlusIcon, Rows2Icon, Rows4Icon, SearchIcon, XCircleIcon,
} from 'lucide-react'
import { SectionCard } from '@/components/composed/section-card'
import { OnboardingBanner } from '@/components/onboarding-banner'
import { PageTour } from '@/components/page-tour'
import { PageSettingsButton } from '@/components/settings/page-settings-button'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useFlash } from '@/hooks/use-flash'
import { useRefreshOnActive } from '@/hooks/use-refresh-on-active'
import { useVisiblePoll } from '@/hooks/use-visible-poll'
import {
  APPLICATIONS_FETCH_LIMIT, applicationsPath, deleteJSON, errorMessage, fetchJSON, fetchNeedsYou, fetchUpcomingInterviews, isConflict, patchJSON,
} from '@/lib/api'
import { MOVE_REFUSED, type StageMove, type StatusAction, stageColumns } from '@/lib/board'
import { type Density, readDensity, saveDensity } from '@/lib/board-density'
import { bulkSummary } from '@/lib/bulk'
import { SEARCH_DEBOUNCE_MS } from '@/lib/constants'
import { applicationName } from '@/lib/display-name'
import { FOLLOW_UPS_PATH } from '@/lib/follow-ups'
import { statusLabel } from '@/lib/format'
import { ADDED_MESSAGE } from '@/lib/manual-application'
import { ALL_BLOCKERS, blockerCounts, matchesBlocker, PENDING_GROUPS_PATH } from '@/lib/pending-groups'
import { BULK_TARGETS, type DialogScope, type StatusEntry, statusRequest } from '@/lib/status-entries'
import { SCHEDULE_PATH } from '@/lib/schedule'
import type {
  ApplicationRow, FollowUps, NeedsYouThread, Outcome, PendingGroup, PendingGroups, ScheduleStatus, StageTypes, Summary, UpcomingInterview,
} from '@/lib/types'
import { AddApplicationDialog } from '@/views/applications/add-application-dialog'
import { ApplicationBoard } from '@/views/applications/application-board'
import { ApplicationList } from '@/views/applications/application-list'
import { ApplicationSheet } from '@/views/applications/application-sheet'
import { FollowUpsCard } from '@/views/applications/follow-ups-card'
import { NeedsYouMailCard } from '@/views/applications/needs-you-mail-card'
import { OutcomeItem } from '@/views/applications/outcome-item'
import { SignalItem } from '@/views/applications/signal-item'
import { ScheduleCard } from '@/views/applications/schedule-card'
import { SelectionToolbar } from '@/views/applications/selection-toolbar'
import { SortMailButton, SortMailStatus, useMailSort } from '@/views/applications/sort-mail-button'
import { SortMailLogButton } from '@/views/applications/sort-mail-log'
import { UpcomingInterviewsCard } from '@/views/applications/upcoming-interviews-card'
import { StatusDialog, type StatusDialogRequest, sendStatus } from '@/views/applications/status-dialog'
import { WaitingOnYouCard } from '@/views/applications/waiting-on-you-card'
import { NOT_SUBMITTED_REASON } from '../../../../src/engine/applications/pending-reasons'

interface ApplicationsViewProps {
  active: boolean
  statuses: string[]
  terminal: string[]
  onAnswered?: () => void
}

type ViewMode = 'board' | 'list'

const VIEW_MODE_KEY = 'applications-view-mode'

function readViewMode(): ViewMode {
  try {
    return localStorage.getItem(VIEW_MODE_KEY) === 'list' ? 'list' : 'board'
  } catch {
    return 'board'
  }
}

function saveViewMode(mode: ViewMode): void {
  try {
    localStorage.setItem(VIEW_MODE_KEY, mode)
  } catch {
    return
  }
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
      <ClipboardListIcon className="size-10 text-muted-foreground/40" aria-hidden />
      <p className="max-w-xs text-sm text-muted-foreground">{children}</p>
    </div>
  )
}

function BoardSkeleton() {
  return (
    <div className="flex gap-4 overflow-hidden" aria-hidden>
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="flex min-w-64 flex-1 flex-col gap-2">
          <Skeleton className="h-5 w-24" />
          <div className="flex flex-col gap-2 p-2">
            {Array.from({ length: 3 }).map((_, j) => (
              <Skeleton key={j} className="h-20 w-full rounded-lg" />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

function ListSkeleton() {
  return (
    <div className="overflow-hidden rounded-lg border border-border" aria-hidden>
      <div className="divide-y divide-border">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="px-4 py-3">
            <Skeleton className="h-5 w-full" />
          </div>
        ))}
      </div>
    </div>
  )
}

export function ApplicationsView({ active, statuses, terminal, onAnswered }: ApplicationsViewProps) {
  const flash = useFlash()
  const [view, setView] = useState<ViewMode>(readViewMode)
  const [density, setDensity] = useState<Density>(readDensity)
  const [filter, setFilter] = useState('')
  const [blocker, setBlocker] = useState(ALL_BLOCKERS)
  const [pendingGroups, setPendingGroups] = useState<PendingGroup[]>([])
  const [search, setSearch] = useState('')
  const [pageIndex, setPageIndex] = useState(0)
  const [q, setQ] = useState('')
  const [showHidden, setShowHidden] = useState(false)
  const [rows, setRows] = useState<ApplicationRow[]>([])
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [outcomes, setOutcomes] = useState<Outcome[]>([])
  const [signals, setSignals] = useState<Outcome[]>([])
  const [followUps, setFollowUps] = useState<FollowUps | null>(null)
  const [schedule, setSchedule] = useState<ScheduleStatus | null>(null)
  const [upcoming, setUpcoming] = useState<UpcomingInterview[]>([])
  const [needsYou, setNeedsYou] = useState<NeedsYouThread[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [types, setTypes] = useState<StageTypes | null>(null)
  const [dialog, setDialog] = useState<{ request: StatusDialogRequest; rows: ApplicationRow[] } | null>(null)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    fetchJSON<StageTypes>('/api/stage-types').then(setTypes).catch((error: unknown) => flash(errorMessage(error), true))
  }, [flash])

  const refresh = useCallback(async () => {
    try {
      void fetchJSON<FollowUps>(FOLLOW_UPS_PATH).then(setFollowUps, () => setFollowUps(null))
      void fetchJSON<ScheduleStatus>(SCHEDULE_PATH).then(setSchedule, () => setSchedule(null))
      void fetchUpcomingInterviews().then(setUpcoming, () => setUpcoming([]))
      void fetchNeedsYou().then(setNeedsYou, () => setNeedsYou([]))
      void fetchJSON<PendingGroups>(PENDING_GROUPS_PATH).then((view) => setPendingGroups(view.groups), () => setPendingGroups([]))
      const [nextSummary, nextRows, nextOutcomes, nextSignals] = await Promise.all([
        fetchJSON<Summary>('/api/summary'),
        fetchJSON<ApplicationRow[]>(applicationsPath({ status: filter, q, limit: APPLICATIONS_FETCH_LIMIT })),
        fetchJSON<Outcome[]>('/api/outcomes?status=needs_match'),
        fetchJSON<Outcome[]>('/api/outcomes?status=awaiting_confirm'),
      ])
      setSummary(nextSummary)
      setRows(nextRows)
      setOutcomes(nextOutcomes)
      setSignals(nextSignals)
      setLoaded(true)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [filter, q])

  useRefreshOnActive(refresh, active)

  useVisiblePoll(refresh, active)

  const mailSort = useMailSort(active, refresh)

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [search])

  if (!active && selected !== null) setSelected(null)

  const close = useCallback(() => setSelected(null), [])

  const chooseView = (value: string[]) => {
    const next = value[0]
    if (next !== 'board' && next !== 'list') return
    setView(next)
    saveViewMode(next)
  }

  const chooseDensity = (value: string[]) => {
    const next = value[0]
    if (next !== 'comfortable' && next !== 'compact') return
    setDensity(next)
    saveDensity(next)
  }

  const changeFilter = (value: string) => {
    setFilter(value)
    setPageIndex(0)
  }

  const changeSearch = (value: string) => {
    setSearch(value)
    setPageIndex(0)
  }

  const runAction = (row: ApplicationRow, action: StatusAction) =>
    setDialog({ request: { target: action.target, title: action.label, subject: applicationName(row).company }, rows: [row] })

  const markNotSubmitted = async (row: ApplicationRow) => {
    setBusyId(row.id)
    try {
      await patchJSON(`/api/applications/${row.id}`, { status: 'pending', pending_reason: NOT_SUBMITTED_REASON, expected_updated_at: row.updated_at })
      flash(`Not Submitted: ${applicationName(row).company}`)
    } catch (error) {
      flash(errorMessage(error), true)
    } finally {
      setBusyId(null)
    }
    await refresh()
  }

  const moveCard = (row: ApplicationRow, move: StageMove) => {
    if (!move.allowed) {
      flash(MOVE_REFUSED, true)
      return
    }
    const column = stageColumns(terminal).find((candidate) => candidate.key === move.to)?.label ?? statusLabel(move.target)
    setDialog({ request: { target: move.target, title: `Move To ${column}`, subject: applicationName(row).company }, rows: [row] })
  }

  const submitOne = async (row: ApplicationRow, title: string, scope: DialogScope, entry: StatusEntry) => {
    setBusyId(row.id)
    try {
      await sendStatus(statusRequest(row.id, scope, entry, row.updated_at))
    } catch (error) {
      if (isConflict(error)) await refresh()
      throw error
    } finally {
      setBusyId(null)
    }
    flash(`${title}: ${applicationName(row).company}`)
    setDialog(null)
    await refresh()
  }

  const added = async () => {
    setAdding(false)
    flash(ADDED_MESSAGE)
    await refresh()
  }

  const openExisting = (id: number) => {
    setAdding(false)
    setSelected(id)
  }

  const changeBlocker = (value: string) => {
    setBlocker(value)
    setPageIndex(0)
  }

  const resetFilters = () => {
    setFilter('')
    setBlocker(ALL_BLOCKERS)
    setSearch('')
    setQ('')
    setPageIndex(0)
  }

  const total = summary ? Object.values(summary.counts).reduce((a, b) => a + b, 0) : 0
  const items = [
    { value: '', label: `All statuses (${total})` },
    ...statuses.map((status) => ({ value: status, label: `${sentence(statusLabel(status))} (${summary?.counts[status] ?? 0})` })),
  ]

  const blockers = blockerCounts(rows)
  const blockerItems = [
    { value: ALL_BLOCKERS, label: 'All Blockers' },
    ...blockers.map((entry) => ({ value: entry.blocker, label: `${entry.label} (${entry.count})` })),
  ]
  const activeBlocker = blockers.some((entry) => entry.blocker === blocker) ? blocker : ALL_BLOCKERS
  const shownRows = rows.filter((row) => matchesBlocker(row, activeBlocker))
  const closedFilter = terminal.includes(filter)
  const activeRows = shownRows.filter((row) => !terminal.includes(row.status))
  const hiddenCount = shownRows.length - activeRows.length
  const listRows = showHidden || closedFilter ? shownRows : activeRows
  const selectedRows = view === 'list' ? listRows.filter((row) => selectedIds.has(row.id)) : []
  const filtersActive = filter !== '' || search.trim() !== '' || activeBlocker !== ALL_BLOCKERS
  const runBulk = async (verb: string, targets: ApplicationRow[], request: (row: ApplicationRow) => Promise<unknown>) => {
    setBulkBusy(true)
    const results = await Promise.allSettled(targets.map(request))
    setBulkBusy(false)
    const summary = bulkSummary(verb, results)
    const failed = summary.failed.map((index) => targets[index]!)
    setSelectedIds(new Set(failed.map((row) => row.id)))
    flash(summary.text, summary.isError)
    await refresh()
    return { summary, failed }
  }

  const bulkSetStatus = (status: string) => setDialog({
    request: { target: status, title: 'Set Status', subject: 'Applies to every selected application', bulk: true },
    rows: selectedRows,
  })

  const submitStatus = async (scope: DialogScope, entry: StatusEntry) => {
    if (!dialog) return
    const targets = dialog.rows.map((row) => rows.find((item) => item.id === row.id) ?? row)
    if (!dialog.request.bulk) return submitOne(targets[0]!, dialog.request.title, scope, entry)
    const { summary, failed } = await runBulk('Updated', targets,
      (row) => sendStatus(statusRequest(row.id, scope, entry, row.updated_at)))
    if (!summary.isError) {
      setDialog(null)
      return
    }
    setDialog({ ...dialog, rows: failed })
    throw new Error(summary.text)
  }

  const bulkDelete = () =>
    void runBulk('Deleted', selectedRows, (row) => deleteJSON(`/api/applications/${row.id}`, { expected_updated_at: row.updated_at }))

  const content = () => {
    if (!loaded) {
      if (failed) return null
      return view === 'board' ? <BoardSkeleton /> : <ListSkeleton />
    }
    if (shownRows.length === 0) {
      return (
        <EmptyState>
          {filter || q || activeBlocker ? 'No applications match the current filters.' : 'No applications yet. Click Add Application, or ask your agent to save or apply to a posting.'}
        </EmptyState>
      )
    }
    if (view === 'board') {
      return (
        <ApplicationBoard
          rows={shownRows}
          terminal={terminal}
          density={density}
          busyId={busyId}
          onOpen={setSelected}
          onAction={runAction}
          onNotSubmitted={(row) => void markNotSubmitted(row)}
          onMove={moveCard}
        />
      )
    }
    if (listRows.length === 0) return <EmptyState>No active applications. Click Show hidden to see closed ones.</EmptyState>
    return (
      <ApplicationList
        rows={listRows}
        open={selected}
        selectedIds={selectedIds}
        onSelectionChange={setSelectedIds}
        onOpen={setSelected}
        pageIndex={pageIndex}
        onPageIndexChange={setPageIndex}
      />
    )
  }

  return (
    <div className="flex flex-col gap-6 animate-in fade-in duration-500">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Everything your agent saved, applied to or is waiting on you for, newest first.</p>
        <div className="flex flex-wrap items-center gap-3">
          {summary && (
            <p className="text-sm text-muted-foreground" title="Applications whose applied date is today, in this computer's time zone">
              Applied Today: <span className="font-medium text-foreground tabular-nums">{summary.applied_today}</span>
            </p>
          )}
          <SortMailButton state={mailSort} />
          <SortMailLogButton view={mailSort.view} />
          <PageSettingsButton tab="applications" />
        </div>
      </div>
      <SortMailStatus view={mailSort.view} />
      <OnboardingBanner page="applications" active={active} />
      <UpcomingInterviewsCard interviews={upcoming} onOpen={setSelected} />
      <NeedsYouMailCard threads={needsYou} onOpen={setSelected} onChanged={refresh} />
      <WaitingOnYouCard groups={pendingGroups} onOpen={setSelected} onChanged={refresh} onAnswered={() => onAnswered?.()} />
      <FollowUpsCard data={followUps} onOpen={setSelected} />
      <ScheduleCard status={schedule} />

      <div className="flex flex-wrap items-center gap-3">
        <Select items={items} value={filter} onValueChange={(value: string | null) => changeFilter(value ?? '')}>
          <SelectTrigger aria-label="Status" data-tour="applications-filters">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((item) => (
              <SelectItem key={item.value || 'all'} value={item.value}>{item.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        {blockers.length > 0 && (
          <Select items={blockerItems} value={activeBlocker} onValueChange={(value: string | null) => changeBlocker(value ?? ALL_BLOCKERS)}>
            <SelectTrigger aria-label="Blocker">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {blockerItems.map((item) => (
                <SelectItem key={item.value || 'all'} value={item.value}>{item.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="relative w-full sm:w-72">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            className="pl-8"
            placeholder="Search company, title, location…"
            aria-label="Search applications"
            value={search}
            onChange={(event) => changeSearch(event.target.value)}
          />
        </div>
        {view === 'list' && loaded && !closedFilter && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="rounded-full text-muted-foreground"
            aria-pressed={showHidden}
            onClick={() => {
              setShowHidden((current) => !current)
              setPageIndex(0)
            }}
          >
            {showHidden ? <EyeOffIcon data-icon="inline-start" aria-hidden /> : <EyeIcon data-icon="inline-start" aria-hidden />}
            Showing {activeRows.length} active · {hiddenCount} hidden (closed) — {showHidden ? 'Hide' : 'Show hidden'}
          </Button>
        )}
        {filtersActive && (
          <Button type="button" variant="outline" onClick={resetFilters}>
            Reset
            <XCircleIcon data-icon="inline-end" aria-hidden />
          </Button>
        )}
        {view === 'board' && (
          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={0}
            value={[density]}
            onValueChange={chooseDensity}
            aria-label="Card density"
            className="sm:ml-auto"
          >
            <ToggleGroupItem value="comfortable" aria-label="Comfortable cards">
              <Rows2Icon data-icon="inline-start" aria-hidden />
              Comfortable
            </ToggleGroupItem>
            <ToggleGroupItem value="compact" aria-label="Compact cards">
              <Rows4Icon data-icon="inline-start" aria-hidden />
              Compact
            </ToggleGroupItem>
          </ToggleGroup>
        )}
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[view]}
          onValueChange={chooseView}
          aria-label="View"
          data-tour="applications-layout"
          className={view === 'board' ? undefined : 'sm:ml-auto'}
        >
          <ToggleGroupItem value="board" aria-label="Board view">
            <KanbanIcon data-icon="inline-start" aria-hidden />
            Board
          </ToggleGroupItem>
          <ToggleGroupItem value="list" aria-label="List view">
            <ListIcon data-icon="inline-start" aria-hidden />
            List
          </ToggleGroupItem>
        </ToggleGroup>
        <Button type="button" size="sm" data-tour="applications-add" onClick={() => setAdding(true)}>
          <PlusIcon data-icon="inline-start" aria-hidden />
          Add Application
        </Button>
      </div>

      {failed && (
        <div role="alert" className="flex items-center gap-3 rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircleIcon className="size-4 shrink-0" aria-hidden />
          <span>Failed to load applications.</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto text-destructive hover:text-destructive"
            onClick={() => void refresh()}
          >
            Retry
          </Button>
        </div>
      )}

      {signals.length > 0 && (
        <SectionCard
          title="Possible Updates"
          description="Interview, assessment and offer emails matched to an application. Confirm records the round; Dismiss drops the email."
        >
          <ul>
            {signals.map((outcome) => <SignalItem key={outcome.id} outcome={outcome} onChanged={refresh} />)}
          </ul>
        </SectionCard>
      )}

      {outcomes.length > 0 && (
        <SectionCard
          title="Needs A Match"
          description="Emails that could not be matched to an application automatically."
        >
          <ul>
            {outcomes.map((outcome) => <OutcomeItem key={outcome.id} outcome={outcome} onChanged={refresh} />)}
          </ul>
        </SectionCard>
      )}

      {content()}

      <SelectionToolbar
        selectedCount={selectedRows.length}
        statuses={BULK_TARGETS}
        busy={bulkBusy}
        onSetStatus={bulkSetStatus}
        onDelete={bulkDelete}
        onClearSelection={() => setSelectedIds(new Set())}
      />

      <StatusDialog request={dialog?.request ?? null} types={types} onClose={() => setDialog(null)} onSubmit={submitStatus} />

      <AddApplicationDialog open={adding} onClose={() => setAdding(false)} onAdded={added} onOpenExisting={openExisting} />

      <ApplicationSheet id={selected} terminal={terminal} onClose={close} onChanged={refresh} />

      <PageTour page="applications" active={active} ready={loaded && rows.length > 0} />
    </div>
  )
}
