import { useCallback, useEffect, useState } from 'react'
import { errorMessage, fetchJSON } from '@/lib/api'
import type { CvDetail } from '@/lib/cvs'

/** Loads one CV; a saved CV never changes, so it is fetched once per id. */
export function useCv(id: number | null) {
  const [cv, setCv] = useState<CvDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (target: number) => {
    setError(null)
    try {
      setCv(await fetchJSON<CvDetail>(`/api/cvs/${target}`))
    } catch (failure) {
      setError(errorMessage(failure))
    }
  }, [])

  useEffect(() => {
    if (id !== null) void load(id)
  }, [id, load])

  const current = id !== null && cv?.cv.id === id ? cv : null
  return { cv: current, error: id === null ? null : error, retry: () => { if (id !== null) void load(id) } }
}
