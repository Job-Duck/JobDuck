import type { Json } from '../helpers'

export interface TestSitesResponse {
  status: number
  body: Json
  headers: Headers
}

export interface TestSitesClientOptions {
  /** Keep a body that is not JSON as its text instead of failing the request. */
  textBodies?: boolean
}

export interface TestSitesClient {
  call(path: string, init?: RequestInit): Promise<TestSitesResponse>
  get(path: string, cookie?: string): Promise<TestSitesResponse>
  post(path: string, body: unknown, cookie?: string): Promise<TestSitesResponse>
}

const parseBody = async (response: Response, textBodies: boolean): Promise<Json> => {
  if (!textBodies) return response.json()
  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

const cookieHeader = (cookie?: string): Record<string, string> => (cookie ? { Cookie: cookie } : {})

export function testSitesClient(url: () => string, { textBodies = false }: TestSitesClientOptions = {}): TestSitesClient {
  const call = async (path: string, init: RequestInit = {}): Promise<TestSitesResponse> => {
    const response = await fetch(`${url()}${path}`, init)
    return { status: response.status, body: await parseBody(response, textBodies), headers: response.headers }
  }
  return {
    call,
    get: (path, cookie) => call(path, cookie ? { headers: cookieHeader(cookie) } : {}),
    post: (path, body, cookie) => call(path, {
      method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...cookieHeader(cookie) },
    }),
  }
}
