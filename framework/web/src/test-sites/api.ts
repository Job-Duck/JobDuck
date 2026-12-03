import type {
  ApplicationView, FieldErrors, FieldValue, PostingDetail, Posting, SearchPage, SiteSummary, SiteView, StartChoice,
} from './types'

export const HTTP_BAD_REQUEST = 400
export const HTTP_UNAUTHORIZED = 401
export const HTTP_NOT_FOUND = 404
export const HTTP_CONFLICT = 409
export const HTTP_GONE = 410

interface ErrorBody {
  error?: string
  errors?: FieldErrors
  gate?: 'sign-in'
}

export class ApiError extends Error {
  readonly status: number
  readonly body: ErrorBody

  constructor(status: number, message: string, body: ErrorBody) {
    super(message)
    this.status = status
    this.body = body
  }
}

export const isSignInGate = (error: unknown) => error instanceof ApiError && error.body.gate === 'sign-in'

export interface GateInput {
  code?: string
  email?: string
  password?: string
  confirmPassword?: string
  humanConfirmed?: boolean
}

export type StepBody = FormData | { values: Record<string, FieldValue> } | GateInput

const POST = 'POST'

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', ...init })
  const body: unknown = await response.json().catch(() => ({}))
  if (!response.ok) {
    const failure = (body ?? {}) as ErrorBody
    const message = failure.error ?? `${init.method ?? 'GET'} ${path} failed with status ${response.status}`
    throw new ApiError(response.status, message, failure)
  }
  return body as T
}

function post<T>(path: string, body: StepBody | object = {}): Promise<T> {
  if (body instanceof FormData) return request<T>(path, { method: POST, body })
  return request<T>(path, { method: POST, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

const siteApi = (siteId: string, ...parts: string[]) =>
  `/${encodeURIComponent(siteId)}/api/${parts.map(encodeURIComponent).join('/')}`

const applicationApi = (siteId: string, applicationId: string, ...parts: string[]) =>
  siteApi(siteId, 'applications', applicationId, ...parts)

export const api = {
  sites: () => request<{ sites: SiteSummary[] }>('/api/sites'),
  site: (siteId: string) => request<SiteView>(siteApi(siteId, 'site')),
  signIn: (siteId: string, email: string, password: string) =>
    post<{ signedIn: boolean; email: string }>(siteApi(siteId, 'sign-in'), { email, password }),
  signOut: (siteId: string) => post<{ signedIn: boolean }>(siteApi(siteId, 'sign-out')),
  search: (siteId: string, query: URLSearchParams) => request<SearchPage>(`${siteApi(siteId, 'postings')}?${query}`),
  recommendations: (siteId: string) => request<{ results: Posting[] }>(siteApi(siteId, 'recommendations')),
  posting: (siteId: string, postingId: string) => request<PostingDetail>(siteApi(siteId, 'postings', postingId)),
  startApplication: (siteId: string, postingId: string, choice: StartChoice = {}) =>
    post<ApplicationView>(siteApi(siteId, 'applications'), { postingId, ...choice }),
  submitStep: (siteId: string, applicationId: string, stepId: string, body: StepBody) =>
    post<ApplicationView>(applicationApi(siteId, applicationId, 'steps', stepId), body),
  confirm: (siteId: string, applicationId: string) =>
    post<ApplicationView>(applicationApi(siteId, applicationId, 'confirm')),
}
