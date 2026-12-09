import { useCallback, useEffect, useState } from 'react'
import { errorMessage, fetchJSON } from '@/lib/api'
import type { CvDetail } from '@/lib/cvs'

/** Loads one CV by id, a saved one or `current`; a saved CV never changes, so it is fetched once per id. */
export function useCv(id: number | string | null) {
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

  const current = id !== null && cv?.cv.id === id ? cv : null
  return { cv: current, error: id === null ? null : error, retry: () => { if (id !== null) load(id) } }
}
