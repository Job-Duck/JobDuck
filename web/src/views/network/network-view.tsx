import { type ReactNode, useCallback, useRef, useState } from 'react'
import { AlertCircleIcon, LockIcon, PlusIcon, SearchIcon, UsersIcon, XCircleIcon } from 'lucide-react'
import { Pager } from '@/components/pager'
import { PageTour } from '@/components/page-tour'
import { PageSettingsButton } from '@/components/settings/page-settings-button'
import { ContactStatusBadge } from '@/components/status-badge'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { go } from '@/hooks/use-hash-route'
import { useRefreshOnActive } from '@/hooks/use-refresh-on-active'
import { useVisiblePoll } from '@/hooks/use-visible-poll'
import { fetchJSON } from '@/lib/api'
import { day } from '@/lib/format'
import {
  CONTACT_ORDER_LABELS, DEFAULT_CONTACT_ORDER, contactChannelLabel, contactIdFromSection, contactOrderLabel, contactRoleLabel,
  SEND_ACCOUNTS_NOT_SET_TITLE, contactSection, contactStatusLabel, contactWarmthLabel, contactsPathFor, filterContacts,
  sendAccountsNotice, statusCounts,
} from '@/lib/network'
import type { ContactRow, ContactsResponse, PermissionsView } from '@/lib/types'
import { AddContactDialog } from '@/views/network/add-contact-dialog'
import { ContactSheet } from '@/views/network/contact-sheet'
import { FilterSelect } from '@/views/network/filter-select'

const PAGE_SIZE = 50

interface NetworkViewProps {
  active: boolean
  section: string | null
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-20 text-center">
      <UsersIcon className="size-10 text-muted-foreground/40" aria-hidden />
      <div className="max-w-sm text-sm text-muted-foreground">{children}</div>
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

function CompanyCell({ contact }: { contact: ContactRow }) {
  return (
    <div className="max-w-56">
      <span className="block truncate text-sm">{contact.company}</span>
      {contact.application_title && (
        <span className="block truncate text-xs text-muted-foreground">{contact.application_title}</span>
      )}
    </div>
  )
}

export function NetworkView({ active, section }: NetworkViewProps) {
  const [data, setData] = useState<ContactsResponse | null>(null)
  const [moduleOn, setModuleOn] = useState<boolean | null>(null)
  const [failed, setFailed] = useState(false)
  const [status, setStatus] = useState('')
  const [channel, setChannel] = useState('')
  const [role, setRole] = useState('')
  const [search, setSearch] = useState('')
  const [offset, setOffset] = useState(0)
  const [order, setOrder] = useState(DEFAULT_CONTACT_ORDER)
  const [adding, setAdding] = useState(false)
  const latestRequest = useRef(0)

  const refresh = useCallback(async () => {
    const request = ++latestRequest.current
    try {
      const [contacts, permissions] = await Promise.all([
        fetchJSON<ContactsResponse>(contactsPathFor(order)),
        fetchJSON<PermissionsView>('/api/permissions'),
      ])
      if (request !== latestRequest.current) return
      setData(contacts)
      setModuleOn(Boolean((permissions.permissions.modules as Record<string, unknown> | undefined)?.network))
      setFailed(false)
    } catch {
      if (request === latestRequest.current) setFailed(true)
    }
  }, [order])

  useRefreshOnActive(refresh, active)
  useVisiblePoll(refresh, active)

  const filterBy = (set: (value: string) => void) => (value: string) => {
    set(value)
    setOffset(0)
  }

  const selected = active ? contactIdFromSection(section) : null
  const open = (id: number) => go('network', contactSection(id))
  const close = useCallback(() => go('network'), [])

  const added = async (id: number) => {
    setAdding(false)
    await refresh()
    open(id)
  }
  const openExisting = (id: number) => {
    setAdding(false)
    open(id)
  }

  const contacts = data?.contacts ?? []
  const statuses = data?.statuses ?? []
  const counts = statusCounts(contacts, statuses)
  const rows = filterContacts(contacts, { status, channel, role, search })
  const page = rows.slice(offset, offset + PAGE_SIZE)
  const accountsNotice = moduleOn === false ? null : sendAccountsNotice(data?.accounts)
  const filtersActive = status !== '' || channel !== '' || role !== '' || search.trim() !== ''

  const resetFilters = () => {
    setStatus('')
    setChannel('')
    setRole('')
    setSearch('')
    setOffset(0)
  }

  const statusItems = [
    { value: '', label: `All Statuses (${contacts.length})` },
    ...statuses.map((value) => ({ value, label: `${contactStatusLabel(value)} (${counts[value] ?? 0})` })),
  ]
  const channelItems = [
    { value: '', label: 'All Channels' },
    ...(data?.channels ?? []).map((value) => ({ value, label: contactChannelLabel(value) })),
  ]
  const orderItems = (data?.orders ?? Object.keys(CONTACT_ORDER_LABELS)).map((value) => ({ value, label: `Sort: ${contactOrderLabel(value)}` }))
  const roleItems = [
    { value: '', label: 'All Roles' },
    ...(data?.roles ?? []).map((value) => ({ value, label: contactRoleLabel(value) })),
  ]

  const content = () => {
    if (!data) return failed ? null : <ListSkeleton />
    if (contacts.length === 0) {
      return moduleOn === false ? (
        <EmptyState>
          <p>The Network module is off, so your agent will not look for people to contact.</p>
          <p className="pt-2">
            Turn it on in <a href="#settings" className="text-primary underline-offset-4 hover:underline">Settings</a>.
          </p>
        </EmptyState>
      ) : (
        <EmptyState>
          <p>No contacts yet. Ask your agent to network for an application, or add someone you know with Add Contact.</p>
        </EmptyState>
      )
    }
    if (rows.length === 0) return <EmptyState><p>No contacts match the current filters.</p></EmptyState>
    return (
      <div className="flex flex-col gap-2">
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead data-tour="network-name-column">Name</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Warmth</TableHead>
                <TableHead>Company</TableHead>
                <TableHead className="hidden sm:table-cell">Channel</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="hidden md:table-cell">Last Activity</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.map((contact) => (
                <TableRow
                  key={contact.id}
                  data-state={contact.id === selected ? 'selected' : undefined}
                  className="cursor-pointer transition-colors"
                  tabIndex={0}
                  onClick={() => open(contact.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && event.target === event.currentTarget) open(contact.id)
                  }}
                >
                  <TableCell>
                    <span className="block max-w-48 truncate text-sm font-medium">{contact.name}</span>
                    {contact.title && <span className="block max-w-48 truncate text-xs text-muted-foreground">{contact.title}</span>}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{contactRoleLabel(contact.role)}</TableCell>
                  <TableCell>
                    <Badge variant={contact.warmth === 'cold' ? 'outline' : 'secondary'}>{contactWarmthLabel(contact.warmth)}</Badge>
                  </TableCell>
                  <TableCell><CompanyCell contact={contact} /></TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground sm:table-cell">
                    {contact.channel ? contactChannelLabel(contact.channel) : '—'}
                  </TableCell>
                  <TableCell><ContactStatusBadge status={contact.status} /></TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                    {day(contact.last_event_at ?? contact.created_at)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <Pager offset={offset} count={page.length} total={rows.length} pageSize={PAGE_SIZE} emptyLabel="No contacts" onPage={setOffset} />
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6 animate-in fade-in duration-500">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Recruiters, hiring managers and founders your agent found or you added, with every message and reply, and how warm each one is.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <div data-tour="network-settings"><PageSettingsButton tab="network" /></div>
          <Button type="button" data-tour="network-add" onClick={() => setAdding(true)} disabled={!data}>
            <PlusIcon data-icon="inline-start" aria-hidden />
            Add Contact
          </Button>
        </div>
      </div>

      <div data-tour="network-filters" className="flex flex-wrap items-center gap-3">
        <FilterSelect label="Status" items={statusItems} value={status} onChange={filterBy(setStatus)} />
        <FilterSelect label="Channel" items={channelItems} value={channel} onChange={filterBy(setChannel)} />
        <FilterSelect label="Role" items={roleItems} value={role} onChange={filterBy(setRole)} />
        <FilterSelect label="Sort" items={orderItems} value={order} onChange={filterBy((value) => setOrder(value || DEFAULT_CONTACT_ORDER))} />
        <div className="relative w-full sm:w-72">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            className="pl-8"
            placeholder="Search name or company…"
            aria-label="Search contacts"
            value={search}
            onChange={(event) => filterBy(setSearch)(event.target.value)}
          />
        </div>
        {filtersActive && (
          <Button type="button" variant="outline" onClick={resetFilters}>
            Reset
            <XCircleIcon data-icon="inline-end" aria-hidden />
          </Button>
        )}
      </div>

      {failed && (
        <div role="alert" className="flex items-center gap-3 rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircleIcon className="size-4 shrink-0" aria-hidden />
          <span>Failed to load contacts.</span>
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

      {accountsNotice && (
        <Alert>
          <LockIcon aria-hidden />
          <AlertTitle>{SEND_ACCOUNTS_NOT_SET_TITLE}</AlertTitle>
          <AlertDescription>{accountsNotice}</AlertDescription>
        </Alert>
      )}

      {content()}

      <ContactSheet
        id={selected}
        statuses={statuses}
        roles={data?.roles ?? []}
        channels={data?.channels ?? []}
        onClose={close}
        onChanged={refresh}
      />
      <AddContactDialog
        open={adding}
        roles={data?.roles ?? []}
        channels={data?.channels ?? []}
        onClose={() => setAdding(false)}
        onAdded={added}
        onOpenExisting={openExisting}
      />
      <PageTour page="network" active={active} ready={contacts.length > 0} />
    </div>
  )
}
