import type { NeedsYouThread, UpcomingInterview } from './types'

export class ApiError extends Error {
  readonly status: number
  readonly data: unknown

  constructor(status: number, message: string, data: unknown = null) {
    super(message)
    this.status = status
    this.data = data
  }
}

const HEADERS = { 'X-JobDuck-Dashboard': '1' }

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, headers: { ...HEADERS } }
  if (body !== undefined) {
    init.headers = { ...HEADERS, 'Content-Type': 'application/json' }
    init.body = JSON.stringify(body)
  }
  const res = await fetch(path, init)
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `${res.status} ${res.statusText}`, data)
  return data as T
}

export const fetchJSON = <T>(path: string) => request<T>('GET', path)
export const putJSON = <T>(path: string, body: unknown) => request<T>('PUT', path, body)
export const postJSON = <T>(path: string, body?: unknown) => request<T>('POST', path, body)
export const patchJSON = <T>(path: string, body: unknown) => request<T>('PATCH', path, body)
export const deleteJSON = <T>(path: string, body?: unknown) => request<T>('DELETE', path, body)

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error))
const HTTP_CONFLICT = 409

export const isConflict = (error: unknown) => error instanceof ApiError && error.status === HTTP_CONFLICT

export type SaveResult = 'saved' | 'reloaded' | 'failed'

export const APPLICATIONS_FETCH_LIMIT = '5000'

export function applicationsPath(params: Record<string, string | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value) query.set(key, value)
  const text = query.toString()
  return `/api/applications${text ? `?${text}` : ''}`
}

export const NEEDS_YOU_PATH = '/api/needs-you'
export const UPCOMING_INTERVIEWS_PATH = '/api/interviews/upcoming'

export const needsYouHandledPath = (threadId: string) => `${NEEDS_YOU_PATH}/${encodeURIComponent(threadId)}/handled`

export const fetchNeedsYou = () => fetchJSON<{ threads: NeedsYouThread[] }>(NEEDS_YOU_PATH).then((body) => body.threads)

export const markNeedsYouHandled = (threadId: string) =>
  postJSON<{ threads: NeedsYouThread[] }>(needsYouHandledPath(threadId)).then((body) => body.threads)

export const fetchUpcomingInterviews = () =>
  fetchJSON<{ interviews: UpcomingInterview[] }>(UPCOMING_INTERVIEWS_PATH).then((body) => body.interviews)
