import { useEffect, useState } from 'react'
import { AGENT_STATUS_PATH, type AgentStatus } from '@/lib/agent-chat'
import { fetchJSON } from '@/lib/api'

const UNAVAILABLE: AgentStatus = {
  available: false, host: '', label: '', canResume: false, canListSessions: false, models: null, efforts: null, hosts: [],
  augment: { model: '', effort: '' },
}

/** The dashboard chat's agent, or null while it loads. */
export function useAgentStatus(): AgentStatus | null {
  const [status, setStatus] = useState<AgentStatus | null>(null)

  useEffect(() => {
    let live = true
    fetchJSON<AgentStatus>(AGENT_STATUS_PATH)
      .then((next) => live && setStatus(next))
      .catch(() => live && setStatus(UNAVAILABLE))
    return () => {
      live = false
    }
  }, [])

  return status
}
