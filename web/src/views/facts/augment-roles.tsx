import { useEffect, useId, useState } from 'react'
import { MessageSquareIcon, SparklesIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { useAgentChat } from '@/hooks/use-agent-chat'
import { type AugmentStart, type ChatState, draftsHref, roleScope } from '@/lib/agent-chat'
import {
  EXPAND_CAP, FILL_GAPS, MAX_DRAFTS_PER_SET, MAX_NOTE_CHARS, type ExperienceRole, defaultExpandCount, expandTarget, isRoleFact,
} from '@/lib/fact-drafts'
import type { AgentStatus } from '@/lib/agent-chat'
import type { ProfileFact } from '@/lib/types'
import { AgentChatCard } from '@/views/facts/agent-chat-card'

type TargetKind = 'expand' | 'fill'

/** The newest draft set the chat's last reply wrote, which the Review Drafts panel opens on. */
export function lastDraftSet(state: ChatState): number | null {
  const last = state.messages.at(-1)
  if (last?.role !== 'agent') return null
  const card = last.cards.filter((item) => item.kind === 'drafts').at(-1)
  return card?.kind === 'drafts' ? card.setId : null
}

interface AugmentDialogProps {
  role: ExperienceRole
  current: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onStart: (start: AugmentStart) => void
}

function AugmentDialog({ role, current, open, onOpenChange, onStart }: AugmentDialogProps) {
  const [kind, setKind] = useState<TargetKind>('expand')
  const [count, setCount] = useState(String(defaultExpandCount(current)))
  const [note, setNote] = useState('')
  const formId = useId()

  const parsed = Number(count)
  const countValid = Number.isInteger(parsed) && parsed >= 1 && parsed <= MAX_DRAFTS_PER_SET
  const valid = kind === 'fill' || countValid

  const start = () => {
    if (!valid) return
    onStart({
      role: { company: role.company, title: role.title, experience_index: role.index },
      target: kind === 'fill' ? FILL_GAPS : expandTarget(parsed),
      ...(note.trim() ? { note: note.trim() } : {}),
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form id={formId} className="grid gap-4" onSubmit={(event) => { event.preventDefault(); start() }}>
          <DialogHeader>
            <DialogTitle>Augment {role.title} At {role.company}</DialogTitle>
            <DialogDescription>
              Your agent drafts bullets for this role. You review, edit and reorder them before any becomes a fact.
              This role has {current} {current === 1 ? 'fact' : 'facts'} now.
            </DialogDescription>
          </DialogHeader>
          <RadioGroup aria-label="Target" value={kind} onValueChange={(next) => setKind(next as TargetKind)} className="grid gap-2">
            <Label className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 has-data-checked:border-primary">
              <RadioGroupItem value="expand" />
              <span className="flex flex-wrap items-center gap-2 font-normal">
                Expand To
                <Input
                  aria-label="Number of bullets"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={MAX_DRAFTS_PER_SET}
                  className="h-7 w-16"
                  value={count}
                  aria-invalid={kind === 'expand' && !countValid}
                  onFocus={() => setKind('expand')}
                  onChange={(event) => setCount(event.target.value)}
                />
                Bullets
              </span>
            </Label>
            <Label className="flex cursor-pointer items-center gap-3 rounded-lg border p-3 has-data-checked:border-primary">
              <RadioGroupItem value="fill" />
              <span className="font-normal">Fill Gaps <span className="text-muted-foreground">— draft only what this role is missing</span></span>
            </Label>
          </RadioGroup>
          {kind === 'expand' && !countValid && (
            <p className="text-xs text-destructive">Pick from 1 to {MAX_DRAFTS_PER_SET} bullets.</p>
          )}
          {kind === 'expand' && countValid && parsed > EXPAND_CAP && (
            <p className="text-xs text-muted-foreground">More than {EXPAND_CAP} bullets is a lot for one role; your CV picks the strongest.</p>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor={`${formId}-note`}>Note (Optional)</Label>
            <Textarea
              id={`${formId}-note`}
              rows={2}
              maxLength={MAX_NOTE_CHARS}
              placeholder="e.g. focus on the data pipeline work"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!valid}>
              <SparklesIcon data-icon="inline-start" aria-hidden="true" />
              Start
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

interface RoleRowProps {
  role: ExperienceRole
  current: number
  status: AgentStatus | null
  onDraftsSaved: () => void
  onProfileSaved: () => void
}

function RoleRow({ role, current, status, onDraftsSaved, onProfileSaved }: RoleRowProps) {
  const scope = roleScope(role)
  const { store, state } = useAgentChat(scope)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const available = status?.available === true
  const hasChat = state.messages.length > 0
  const showChat = chatOpen || state.running

  useEffect(() => store.onDone(() => {
    const setId = lastDraftSet(store.getState())
    onDraftsSaved()
    if (setId !== null) window.location.hash = draftsHref(setId)
  }), [store, onDraftsSaved])

  const start = (augment: AugmentStart) => {
    setDialogOpen(false)
    setChatOpen(true)
    void store.send('', augment)
  }

  const reason = !available ? 'Set up an agent to augment from the dashboard.' : state.running ? 'Your agent is working on this role.' : undefined

  return (
    <li className="space-y-2 rounded-md border px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium break-words">{role.title} <span className="font-normal text-muted-foreground">at {role.company}</span></p>
          <p className="text-xs text-muted-foreground">{current} {current === 1 ? 'fact' : 'facts'}</p>
        </div>
        <div className="flex items-center gap-1.5">
          {hasChat && !state.running && (
            <Button type="button" variant="ghost" size="xs" aria-expanded={chatOpen} onClick={() => setChatOpen((open) => !open)}>
              <MessageSquareIcon data-icon="inline-start" aria-hidden="true" />
              {chatOpen ? 'Hide Chat' : 'Show Chat'}
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={reason !== undefined}
            title={reason}
            aria-label={`Augment ${role.title} at ${role.company}`}
            onClick={() => setDialogOpen(true)}
          >
            <SparklesIcon data-icon="inline-start" aria-hidden="true" />
            Augment
          </Button>
        </div>
      </div>
      {showChat && (
        <AgentChatCard
          scope={scope}
          title={`Augment ${role.title} At ${role.company}`}
          description="Your agent drafts this role's bullets here. Review Drafts opens when it saves them."
          placeholder="Ask your agent about this role…"
          onDone={onDraftsSaved}
          onProfileSaved={onProfileSaved}
        />
      )}
      <AugmentDialog key={dialogOpen ? 'open' : 'closed'} role={role} current={current} open={dialogOpen} onOpenChange={setDialogOpen} onStart={start} />
    </li>
  )
}

interface AugmentRolesProps {
  roles: ExperienceRole[]
  facts: ProfileFact[]
  status: AgentStatus | null
  onDraftsSaved: () => void
  onProfileSaved: () => void
}

export function AugmentRoles({ roles, facts, status, onDraftsSaved, onProfileSaved }: AugmentRolesProps) {
  if (roles.length === 0) return null
  const factCount = (role: ExperienceRole) => facts.filter((fact) => fact.status !== 'archived' && isRoleFact(fact, role)).length
  return (
    <section aria-labelledby="augment-roles-title" className="space-y-2">
      <h2 id="augment-roles-title" className="text-sm font-medium">Your Roles</h2>
      <ul className="space-y-1.5">
        {roles.map((role) => (
          <RoleRow
            key={`${role.index}-${role.company}-${role.title}`}
            role={role}
            current={factCount(role)}
            status={status}
            onDraftsSaved={onDraftsSaved}
            onProfileSaved={onProfileSaved}
          />
        ))}
      </ul>
    </section>
  )
}
