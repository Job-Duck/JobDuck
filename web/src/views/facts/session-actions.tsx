import { useEffect, useState } from 'react'
import { CheckIcon, FolderOpenIcon, LoaderCircleIcon, TerminalIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useFlash } from '@/hooks/use-flash'
import {
  AGENT_SESSIONS_PATH, entryPointLabel, resumeCommandPath, type HostSession, type OpenedSession,
} from '@/lib/agent-chat'
import { errorMessage, fetchJSON } from '@/lib/api'
import { ageText } from '@/lib/fact-drafts'

const COPIED_MS = 2000

/** Copies the server-built command that reopens this chat's session in the user's own terminal. */
export function ContinueInTerminalButton({ sessionId }: { sessionId: string }) {
  const flash = useFlash()
  const [fetched, setFetched] = useState<{ sessionId: string; command: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const command = fetched?.sessionId === sessionId ? fetched.command : null

  useEffect(() => {
    let live = true
    fetchJSON<{ command: string }>(resumeCommandPath(sessionId))
      .then((body) => live && setFetched({ sessionId, command: body.command }))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [sessionId])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    if (command === null) return
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
    } catch (error) {
      flash(`Could not copy the command: ${errorMessage(error)}`, true)
    }
  }

  return (
    <Button type="button" variant="outline" size="sm" disabled={command === null} title={command ?? undefined} onClick={() => void copy()}>
      {copied ? <CheckIcon data-icon="inline-start" aria-hidden="true" /> : <TerminalIcon data-icon="inline-start" aria-hidden="true" />}
      <span aria-live="polite">{copied ? 'Command Copied' : 'Continue In Terminal'}</span>
    </Button>
  )
}

type Listing = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; sessions: HostSession[] }

function SessionList({ onPick }: { onPick: (session: HostSession) => void }) {
  const [listing, setListing] = useState<Listing>({ state: 'loading' })

  useEffect(() => {
    let live = true
    fetchJSON<{ sessions: HostSession[] }>(AGENT_SESSIONS_PATH)
      .then((body) => live && setListing({ state: 'ready', sessions: body.sessions }))
      .catch((error: unknown) => live && setListing({ state: 'error', message: errorMessage(error) }))
    return () => {
      live = false
    }
  }, [])

  if (listing.state === 'loading') {
    return (
      <p className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        <LoaderCircleIcon className="size-3.5 motion-safe:animate-spin" aria-hidden="true" />
        Loading Sessions…
      </p>
    )
  }
  if (listing.state === 'error') return <p className="text-sm text-destructive">Could not list sessions: {listing.message}</p>
  if (listing.sessions.length === 0) return <p className="text-sm text-muted-foreground">No sessions in this workspace folder yet.</p>
  return (
    <ul aria-label="Recent sessions" className="flex max-h-80 flex-col gap-1 overflow-y-auto">
      {listing.sessions.map((session) => (
        <li key={session.id}>
          <button
            type="button"
            onClick={() => onPick(session)}
            className="flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{session.title}</span>
              <span className="block text-xs text-muted-foreground">
                <time dateTime={session.updatedAt}>{ageText(session.updatedAt)}</time>
              </span>
            </span>
            <Badge variant="outline">{entryPointLabel(session.entryPoint)}</Badge>
          </button>
        </li>
      ))}
    </ul>
  )
}

interface OpenSessionButtonProps {
  label: string
  disabled: boolean
  onOpen: (session: OpenedSession) => void
}

/** Lists the host's recent sessions for this workspace; the one picked is resumed by the chat's next message. */
export function OpenSessionButton({ label, disabled, onOpen }: OpenSessionButtonProps) {
  const [open, setOpen] = useState(false)

  const pick = (session: HostSession) => {
    onOpen({ id: session.id, title: session.title })
    setOpen(false)
  }

  return (
    <>
      <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => setOpen(true)}>
        <FolderOpenIcon data-icon="inline-start" aria-hidden="true" />
        Open Session
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Open Session</DialogTitle>
            <DialogDescription>
              Pick a recent {label} session from this workspace folder. Your next message continues it; its earlier turns stay in that session.
            </DialogDescription>
          </DialogHeader>
          {open && <SessionList onPick={pick} />}
        </DialogContent>
      </Dialog>
    </>
  )
}
