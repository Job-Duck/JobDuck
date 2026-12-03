import { useCallback, useEffect, useMemo, useState } from 'react'
import { ApiError, isSignInGate } from './api'

export type Resource<T> =
  | { status: 'loading' }
  | { status: 'ready'; data: T }
  | { status: 'sign-in' }
  | { status: 'error'; message: string; httpStatus?: number }

interface Settled<T> {
  token: { load: () => Promise<T>; version: number }
  resource: Resource<T>
}

const LOADING = { status: 'loading' } as const

function failureOf<T>(error: unknown): Resource<T> {
  if (isSignInGate(error)) return { status: 'sign-in' }
  if (error instanceof ApiError) return { status: 'error', message: error.message, httpStatus: error.status }
  return { status: 'error', message: error instanceof Error ? error.message : String(error) }
}

export function useResource<T>(load: () => Promise<T>): { resource: Resource<T>; reload: () => void } {
  const [version, setVersion] = useState(0)
  const [settled, setSettled] = useState<Settled<T> | null>(null)
  const token = useMemo(() => ({ load, version }), [load, version])

  useEffect(() => {
    let live = true
    load().then(
      (data) => { if (live) setSettled({ token, resource: { status: 'ready', data } }) },
      (error: unknown) => { if (live) setSettled({ token, resource: failureOf<T>(error) }) },
    )
    return () => { live = false }
  }, [load, token])

  const reload = useCallback(() => setVersion((current) => current + 1), [])
  return { resource: currentResource(settled, token), reload }
}

function currentResource<T>(settled: Settled<T> | null, token: Settled<T>['token']): Resource<T> {
  if (!settled) return LOADING
  if (settled.token === token) return settled.resource
  const reloadingSameData = settled.token.load === token.load && settled.resource.status === 'ready'
  return reloadingSameData ? settled.resource : LOADING
}
