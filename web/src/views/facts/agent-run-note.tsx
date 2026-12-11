import type { AgentStatus } from '@/lib/agent-chat'
import { AGENT_SETTINGS_HREF, runChoiceText } from '@/lib/agent-settings'

/** The model and effort an augment run starts with, from Settings, with the link to change them there. */
export function AgentRunNote({ status }: { status: AgentStatus | null }) {
  if (!status?.available || (!status.models && !status.efforts)) return null
  return (
    <p className="text-xs text-muted-foreground">
      Runs with {status.label}: <span className="font-medium text-foreground">{runChoiceText(status, status.augment)}</span>.{' '}
      <a className="underline underline-offset-2 hover:text-foreground" href={AGENT_SETTINGS_HREF}>Change In Settings</a>
    </p>
  )
}
