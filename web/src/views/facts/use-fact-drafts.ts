import { useCallback, useState } from 'react'
import { useFlash } from '@/hooks/use-flash'
import { useRefreshOnActive } from '@/hooks/use-refresh-on-active'
import { useVisiblePoll } from '@/hooks/use-visible-poll'
import { errorMessage, fetchJSON } from '@/lib/api'
import { type FactDraftSet, draftSetPath, openDraftSetsPath } from '@/lib/fact-drafts'

export interface FactDrafts {
  openSets: FactDraftSet[]
  /** The set the route names, once loaded; null while it loads or when it failed to. */
  current: FactDraftSet | null
  currentError: string | null
  setCurrent: (set: FactDraftSet) => void
  refresh: () => Promise<void>
}

type Named = { id: number; set: FactDraftSet; error: null } | { id: number; set: null; error: string }

async function loadNamed(id: number): Promise<Named> {
  try {
    return { id, set: (await fetchJSON<{ set: FactDraftSet }>(draftSetPath(id))).set, error: null }
  } catch (error) {
    return { id, set: null, error: errorMessage(error) }
  }
}

/** The open draft sets from any source, and the set the route names, open or closed. */
export function useFactDrafts(active: boolean, setId: number | null): FactDrafts {
  const flash = useFlash()
  const [openSets, setOpenSets] = useState<FactDraftSet[]>([])
  const [named, setNamed] = useState<Named | null>(null)

  const refresh = useCallback(async () => {
    try {
      const [open, next] = await Promise.all([
        fetchJSON<{ sets: FactDraftSet[] }>(openDraftSetsPath),
        setId === null ? Promise.resolve(null) : loadNamed(setId),
      ])
      setOpenSets(open.sets)
      if (next) setNamed(next)
    } catch (error) {
      flash(errorMessage(error), true)
    }
  }, [flash, setId])

  useRefreshOnActive(refresh, active)
  useVisiblePoll(refresh, active)

  const setCurrent = useCallback((set: FactDraftSet) => {
    setNamed({ id: set.id, set, error: null })
    setOpenSets((sets) => (set.status === 'open'
      ? sets.map((open) => (open.id === set.id ? set : open))
      : sets.filter((open) => open.id !== set.id)))
  }, [])

  const matches = named !== null && named.id === setId
  return {
    openSets,
    current: matches ? named.set : null,
    currentError: matches ? named.error : null,
    setCurrent,
    refresh,
  }
}
