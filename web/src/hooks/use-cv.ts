import { useCallback, useEffect, useState } from 'react'
import { errorMessage, fetchJSON } from '@/lib/api'
import type { CvDetail } from '@/lib/cvs'

/**
 * Loads one CV by id, a saved one or `current`. A saved CV never changes, so it is fetched once per id; a `live` one (the
 * Current Profile, while it is not being edited) is fetched again whenever the window regains focus, so facts accepted
 * elsewhere show up.
 */
export function useCv(id: number | string | null, { live = false }: { live?: boolean } = {}) {
  const [cv, setCv] = useState<CvDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback((target: number | string) => {
    fetchJSON<CvDetail>(`/api/cvs/${target}`).then(
      (detail) => {
        setCv(detail)
        setError(null)
      },
      (failure) => setError(errorMessage(failure)),
    )
  }, [])

  useEffect(() => {
    if (id !== null) load(id)
  }, [id, load])

  useEffect(() => {
    if (!live || id === null) return
    const onFocus = () => load(id)
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [live, id, load])

  const current = id !== null && cv?.cv.id === id ? cv : null
  return { cv: current, error: id === null ? null : error, retry: () => { if (id !== null) load(id) } }
}
