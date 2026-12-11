import { useEffect, useState } from 'react'
import { SparklesIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAgentChat } from '@/hooks/use-agent-chat'
import { useAgentStatus } from '@/hooks/use-agent-status'
import { SKILLS_CHAT_SCOPE, augmentSkillsBlock } from '@/lib/agent-chat'
import { fetchJSON } from '@/lib/api'
import { SETTINGS_DOC } from '@/lib/docs'
import type { PermissionsView } from '@/lib/types'
import { AgentChatCard } from '@/views/facts/agent-chat-card'
import { AgentRunNote } from '@/views/facts/agent-run-note'

/** The Augment Skills button and its chat, which runs the augment skill's Skills part from a server prompt. */
export function AugmentSkills({ active, onDone }: { active: boolean; onDone: () => void }) {
  const agent = useAgentStatus()
  const { store, state } = useAgentChat(SKILLS_CHAT_SCOPE)
  const [permissions, setPermissions] = useState<PermissionsView['permissions'] | null>(null)
  const [chatOpen, setChatOpen] = useState(false)

  useEffect(() => {
    if (!active) return
    let live = true
    fetchJSON<PermissionsView>(SETTINGS_DOC.url)
      .then((view) => live && setPermissions(view.permissions))
      .catch(() => live && setPermissions(null))
    return () => {
      live = false
    }
  }, [active])

  const reason = agent !== null && !agent.available
    ? 'Set up an agent to augment from the dashboard.'
    : permissions === null ? 'Loading your settings…' : augmentSkillsBlock(permissions) ?? (state.running ? 'Your agent is researching skills.' : null)

  const start = () => {
    setChatOpen(true)
    void store.send('', { mode: 'skills' })
  }

  return (
    <div className="space-y-2">
      <div data-tour="skills-augment" className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={reason !== null} onClick={start}>
          <SparklesIcon data-icon="inline-start" aria-hidden="true" />
          Augment Skills
        </Button>
        {reason !== null && <p className="text-xs text-muted-foreground">{reason}</p>}
      </div>
      <AgentRunNote status={agent} />
      {(chatOpen || state.running || state.messages.length > 0) && (
        <AgentChatCard
          scope={SKILLS_CHAT_SCOPE}
          title="Augment Skills"
          description="Your agent researches postings for your target titles. The skills it proposes appear under Proposed Skills."
          placeholder="Ask your agent about your skills…"
          onDone={onDone}
          onProfileSaved={onDone}
        />
      )}
    </div>
  )
}
