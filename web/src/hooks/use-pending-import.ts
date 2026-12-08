import { useEffect, useMemo, useRef, useState } from 'react'
import { useOnboarding } from '@/hooks/use-onboarding'
import { PENDING_IMPORT_POLL_MS, type PendingImport, pendingImport } from '@/lib/onboarding'
import type { OnboardingStatus } from '@/lib/types'

/**
 * The files the agent has yet to import, polled every PENDING_IMPORT_POLL_MS while any wait; onImported runs once the
 * list empties. A failed status fetch keeps the last known state.
 */
export function usePendingImport(active: boolean, onImported: () => void): PendingImport | null {
  const { status } = useOnboarding(active, null, PENDING_IMPORT_POLL_MS)
  const [known, setKnown] = useState<OnboardingStatus | null>(null)
  if (status !== null && status !== known) setKnown(status)
  const pending = useMemo(() => pendingImport(known), [known])
  const waiting = useRef(false)

  useEffect(() => {
    if (waiting.current && pending === null) onImported()
    waiting.current = pending !== null
  }, [pending, onImported])

  return active ? pending : null
}
