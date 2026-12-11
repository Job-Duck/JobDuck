import { useCallback, useEffect, useState } from 'react'
import { POLL_MS, useVisiblePoll } from '@/hooks/use-visible-poll'
import { fetchJSON } from '@/lib/api'
import type { OnboardingStatus } from '@/lib/types'
import { ONBOARDING_URL } from '@/lib/wizard-start'

/** Polls the onboarding status, every pendingPollMs while files wait for the agent and every POLL_MS otherwise. */
export function useOnboarding(active: boolean, refreshKey: unknown = null, pendingPollMs: number = POLL_MS) {
  const [status, setStatus] = useState<OnboardingStatus | null>(null)

  const refresh = useCallback(() => {
    fetchJSON<OnboardingStatus>(ONBOARDING_URL).then(setStatus, () => setStatus(null))
  }, [])

  useEffect(() => {
    if (active) refresh()
  }, [active, refresh, refreshKey])

  useEffect(() => {
    if (!active) return
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [active, refresh])

  const pending = (status?.pending_imports.length ?? 0) > 0
  useVisiblePoll(refresh, active, pending ? pendingPollMs : POLL_MS)

  return { status, refresh }
}
