import { BotIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { AGENT_WILL_READ } from '@/lib/display-name'

export function AgentWillReadBadge() {
  return (
    <Badge variant="outline" className="shrink-0 gap-1 text-muted-foreground" title="Your agent reads this posting at its next session">
      <BotIcon aria-hidden />
      {AGENT_WILL_READ}
    </Badge>
  )
}
