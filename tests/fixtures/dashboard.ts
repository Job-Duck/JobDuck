import type { Json } from '../helpers'
import { type Dashboard, type DashboardOptions, startDashboard } from '../../src/dashboard/server'

export interface DashboardResponse {
  res: Response
  body: Json
}

export interface DashboardClient {
  get(path: string): Promise<DashboardResponse>
  post(path: string, body?: unknown, headers?: Record<string, string>): Promise<DashboardResponse>
}

export const startTestDashboard = (options: DashboardOptions): Promise<Dashboard> =>
  startDashboard({ port: 0, open: false, out: () => undefined, ...options })

export function dashboardClient(url: () => string): DashboardClient {
  const read = async (res: Response): Promise<DashboardResponse> => ({ res, body: await res.json() as Json })
  return {
    get: async (path) => read(await fetch(`${url()}${path}`)),
    post: async (path, body, headers = {}) => read(await fetch(`${url()}${path}`, {
      method: 'POST',
      headers: { 'X-JobDuck-Dashboard': '1', 'Content-Type': 'application/json', Origin: url(), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })),
  }
}
