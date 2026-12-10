import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LookupLike } from '../../src/engine/posting/fetch'
import type { FetchLike } from '../../src/engine/sources/freehire/client'

export const PUBLIC_ADDRESS = '93.184.215.14'

export type Route = () => Response
export type RouteMap = Record<string, Route>
export type RouteFinder = (url: string) => Route | undefined

export interface FetchCall { url: string; init: RequestInit | undefined }

export interface FakeFetch {
  fetch: FetchLike
  calls: FetchCall[]
  urls: string[]
  unexpected: string[]
  reset(): void
}

export function routes(table: RouteMap | RouteFinder): FakeFetch {
  const find: RouteFinder = typeof table === 'function' ? table : (url) => table[url]
  const calls: FetchCall[] = []
  const urls: string[] = []
  const unexpected: string[] = []
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init })
    urls.push(url)
    const route = find(url)
    if (!route) {
      unexpected.push(url)
      throw new Error(`unexpected URL ${url}`)
    }
    return route()
  }
  const reset = () => {
    calls.length = 0
    urls.length = 0
  }
  return { fetch, calls, urls, unexpected, reset }
}

export const html = (body: string, status = 200): Route => () =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })

export const json = (body: unknown): Route => () => Response.json(body)

export const jsonText = (body: string): Route => () =>
  new Response(body, { headers: { 'content-type': 'application/json' } })

export const redirect = (location: string, status = 302): Route => () =>
  new Response(null, { status, headers: { location } })

export function lookupTable(table: Record<string, string[]>, unexpected?: string[]): LookupLike {
  return async (hostname) => {
    const addresses = table[hostname]
    if (!addresses) {
      unexpected?.push(`lookup ${hostname}`)
      throw new Error(`unexpected lookup ${hostname}`)
    }
    return addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }))
  }
}

export const anyHostLookup = (address = PUBLIC_ADDRESS): LookupLike => async () => [{ address, family: 4 }]

export const postingFixture = (name: string): string =>
  readFileSync(join(import.meta.dir, 'postings', name), 'utf8')
