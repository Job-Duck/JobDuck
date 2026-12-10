import { lookup as dnsLookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { pipeline, Readable, type Transform } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { BYTES_PER_MIB } from '../common/bytes'
import type { LookupLike, NetDeps } from '../common/deps'
import type { FetchLike } from '../common/fetch'
import { USER_AGENT } from '../sources/freehire/client'
import {
  HTTP_CLIENT_ERROR_MIN, HTTP_NO_CONTENT, HTTP_NOT_MODIFIED, HTTP_REDIRECT_MIN, HTTP_RESET_CONTENT,
} from '../common/http-status'

export const MAX_REDIRECTS = 5
export const FETCH_TIMEOUT_MS = 15_000
export const MAX_BODY_BYTES = 2 * BYTES_PER_MIB
export const PAGE_ACCEPT = 'text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8'
export const JSON_ACCEPT = 'application/json'

export type { LookupLike } from '../common/deps'

export interface PinnedAddress {
  address: string
  family: number
}

export interface PinnedRequest {
  headers: Record<string, string>
  signal: AbortSignal
}

export type PinnedFetch = (url: URL, target: PinnedAddress, init: PinnedRequest) => Promise<Response>

export interface SafeFetchDeps extends Pick<NetDeps, 'fetch' | 'lookup'> {
  pinned?: PinnedFetch
  timeoutMs?: number
  maxBytes?: number
  userAgent?: string
}

export interface SafeResponse {
  url: string
  status: number
  contentType: string
  body: string
}

export type RefusalReason =
  | 'invalid_url' | 'scheme' | 'credentials' | 'port' | 'private_address' | 'dns' | 'redirect_limit'
  | 'redirect_without_location' | 'content_type' | 'too_large' | 'timeout' | 'network'

export class FetchRefused extends Error {
  constructor(readonly reason: RefusalReason, message: string) {
    super(message)
    this.name = 'FetchRefused'
  }
}

const defaultLookup: LookupLike = (hostname) => dnsLookup(hostname, { all: true, verbatim: true })

const IPV4 = 4
const IPV6 = 6
const IPV4_OCTETS = 4
const MAX_OCTET = 255
const BITS_PER_OCTET = 8
const OCTET_MASK = 0xff
const IPV6_HEXTETS = 8
const HEX_RADIX = 16
const GLOBAL_UNICAST_MASK = 0xe000
const GLOBAL_UNICAST_PREFIX = 0x2000
const TEREDO_AND_DOCUMENTATION_PREFIX = 0x2001
const DOCUMENTATION_SECOND_HEXTET = 0x0db8
const SIX_TO_FOUR_PREFIX = 0x2002

const NON_PUBLIC_IPV4_SUBNETS = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24',
  '192.0.2.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
]
const NON_PUBLIC_IPV4 = new BlockList()
for (const subnet of NON_PUBLIC_IPV4_SUBNETS) {
  const [network, prefix] = subnet.split('/') as [string, string]
  NON_PUBLIC_IPV4.addSubnet(network, Number(prefix), 'ipv4')
}

function ipv4Octets(address: string): number[] | undefined {
  const parts = address.split('.')
  if (parts.length !== IPV4_OCTETS || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > MAX_OCTET)) return undefined
  return parts.map(Number)
}

export function isPublicIpv4(address: string): boolean {
  const octets = ipv4Octets(address)
  if (!octets) return false
  return !NON_PUBLIC_IPV4.check(octets.join('.'), 'ipv4')
}

function ipv6Hextets(address: string): number[] | undefined {
  let text = address.toLowerCase().replace(/%.*$/, '')
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (v4) {
    const octets = ipv4Octets(v4[1]!)
    if (!octets) return undefined
    const hextet = (high: number, low: number) => ((high << BITS_PER_OCTET) | low).toString(HEX_RADIX)
    text = `${text.slice(0, v4.index)}${hextet(octets[0]!, octets[1]!)}:${hextet(octets[2]!, octets[3]!)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return undefined
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const fill = halves.length === 2 ? IPV6_HEXTETS - head.length - tail.length : 0
  if (fill < 0 || (halves.length === 1 && head.length !== IPV6_HEXTETS)) return undefined
  const groups = [...head, ...Array<string>(fill).fill('0'), ...tail]
  if (groups.length !== IPV6_HEXTETS || groups.some((group) => !/^[0-9a-f]{1,4}$/.test(group))) return undefined
  return groups.map((group) => Number.parseInt(group, HEX_RADIX))
}

export function isPublicIpv6(address: string): boolean {
  const h = ipv6Hextets(address)
  if (!h) return false
  const [first, second] = h as [number, number]
  if ((first & GLOBAL_UNICAST_MASK) !== GLOBAL_UNICAST_PREFIX) return false
  if (first === TEREDO_AND_DOCUMENTATION_PREFIX && (second === DOCUMENTATION_SECOND_HEXTET || second === 0)) return false
  if (first === SIX_TO_FOUR_PREFIX) {
    return isPublicIpv4(`${second >> BITS_PER_OCTET}.${second & OCTET_MASK}.${h[2]! >> BITS_PER_OCTET}.${h[2]! & OCTET_MASK}`)
  }
  return true
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === IPV4) return isPublicIpv4(address)
  if (family === IPV6) return isPublicIpv6(address)
  return false
}

interface CheckedUrl {
  url: URL
  target: PinnedAddress
}

async function checkUrl(raw: string, lookup: LookupLike): Promise<CheckedUrl> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new FetchRefused('invalid_url', `not a URL: ${raw}`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new FetchRefused('scheme', `refused scheme ${url.protocol}`)
  if (url.username !== '' || url.password !== '') throw new FetchRefused('credentials', 'refused URL with credentials')
  if (url.port !== '') throw new FetchRefused('port', `refused non-default port ${url.port}`)
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost')) throw new FetchRefused('private_address', `refused host ${host}`)
  if (isIP(host) !== 0) {
    if (!isPublicAddress(host)) throw new FetchRefused('private_address', `refused address ${host}`)
    return { url, target: { address: host, family: isIP(host) } }
  }
  let addresses: { address: string; family: number }[]
  try {
    addresses = await lookup(host)
  } catch (error) {
    throw new FetchRefused('dns', `could not resolve ${host}: ${(error as Error).message}`)
  }
  if (addresses.length === 0) throw new FetchRefused('dns', `no addresses for ${host}`)
  const blocked = addresses.find((entry) => !isPublicAddress(entry.address))
  if (blocked) throw new FetchRefused('private_address', `${host} resolves to non-public ${blocked.address}`)
  const first = addresses[0]!
  return { url, target: { address: first.address, family: first.family === IPV6 || isIP(first.address) === IPV6 ? IPV6 : IPV4 } }
}

export const pinnedLookup = (target: PinnedAddress): LookupFunction => (_hostname, options, callback) => {
  if (options.all) callback(null, [target])
  else callback(null, target.address, target.family)
}

const DECODERS: Record<string, () => Transform> = {
  gzip: createGunzip, 'x-gzip': createGunzip, deflate: createInflate, br: createBrotliDecompress,
}
const NULL_BODY_STATUSES = new Set([HTTP_NO_CONTENT, HTTP_RESET_CONTENT, HTTP_NOT_MODIFIED])

export const pinnedFetch: PinnedFetch = (url, target, init) => new Promise((resolve, reject) => {
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest
  const headers = { ...init.headers, 'Accept-Encoding': 'gzip, deflate, br' }
  const req = request(url, { method: 'GET', headers, lookup: pinnedLookup(target), signal: init.signal }, (res) => {
    try {
      const responseHeaders = new Headers()
      for (const [name, value] of Object.entries(res.headers)) {
        for (const item of [value ?? []].flat()) responseHeaders.append(name, item)
      }
      const status = res.statusCode ?? 0
      if (NULL_BODY_STATUSES.has(status)) {
        res.resume()
        resolve(new Response(null, { status, headers: responseHeaders }))
        return
      }
      const decoder = DECODERS[(responseHeaders.get('content-encoding') ?? '').trim().toLowerCase()]
      if (decoder) {
        responseHeaders.delete('content-encoding')
        responseHeaders.delete('content-length')
      }
      const stream = decoder ? pipeline(res, decoder(), () => {}) : res
      resolve(new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers: responseHeaders }))
    } catch (error) {
      res.destroy()
      reject(error)
    }
  })
  req.on('error', reject)
  req.end()
})

const viaFetch = (fetchImpl: FetchLike): PinnedFetch => (url, _target, init) =>
  fetchImpl(url.href, { method: 'GET', headers: init.headers, redirect: 'manual', signal: init.signal })

const ALLOWED_TYPES = /^(?:text\/html|application\/xhtml\+xml|application\/(?:[\w.-]+\+)?json|text\/plain|text\/json)$/i

async function readBody(response: Response, maxBytes: number, contentType: string): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel()
    throw new FetchRefused('too_large', `body of ${declared} bytes exceeds ${maxBytes}`)
  }
  const chunks: Uint8Array[] = []
  let total = 0
  const reader = response.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel()
      throw new FetchRefused('too_large', `body exceeds ${maxBytes} bytes`)
    }
    chunks.push(value)
  }
  const charset = /charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1]
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder((charset ?? 'utf-8') as ConstructorParameters<typeof TextDecoder>[0])
  } catch {
    decoder = new TextDecoder('utf-8')
  }
  return decoder.decode(Buffer.concat(chunks))
}

async function fetchChain(start: string, deps: SafeFetchDeps, accept: string, signal: AbortSignal): Promise<SafeResponse> {
  const transport = deps.pinned ?? (deps.fetch ? viaFetch(deps.fetch) : pinnedFetch)
  const lookup = deps.lookup ?? defaultLookup
  const headers = { 'User-Agent': deps.userAgent ?? USER_AGENT, Accept: accept }
  let current = start
  for (let redirects = 0; ; redirects++) {
    const { url, target } = await checkUrl(current, lookup)
    let response: Response
    try {
      response = await transport(url, target, { headers, signal })
    } catch (error) {
      if (error instanceof FetchRefused) throw error
      throw new FetchRefused(signal.aborted ? 'timeout' : 'network', `fetch failed for ${url.href}: ${(error as Error).message}`)
    }
    if (response.status >= HTTP_REDIRECT_MIN && response.status < HTTP_CLIENT_ERROR_MIN) {
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (!location) throw new FetchRefused('redirect_without_location', `HTTP ${response.status} without Location`)
      if (redirects >= MAX_REDIRECTS) throw new FetchRefused('redirect_limit', `more than ${MAX_REDIRECTS} redirects`)
      current = new URL(location, url).href
      continue
    }
    const contentType = response.headers.get('content-type') ?? ''
    const mediaType = contentType.split(';')[0]!.trim()
    if (!ALLOWED_TYPES.test(mediaType)) {
      await response.body?.cancel()
      if (!response.ok) return { url: url.href, status: response.status, contentType, body: '' }
      throw new FetchRefused('content_type', `refused content type ${mediaType || '(none)'}`)
    }
    let body: string
    try {
      body = await readBody(response, deps.maxBytes ?? MAX_BODY_BYTES, contentType)
    } catch (error) {
      if (error instanceof FetchRefused) throw error
      throw new FetchRefused(signal.aborted ? 'timeout' : 'network', `reading ${url.href} failed: ${(error as Error).message}`)
    }
    return { url: url.href, status: response.status, contentType: mediaType.toLowerCase(), body }
  }
}

export async function safeFetch(url: string, deps: SafeFetchDeps = {}, accept = PAGE_ACCEPT): Promise<SafeResponse> {
  const controller = new AbortController()
  const timeoutMs = deps.timeoutMs ?? FETCH_TIMEOUT_MS
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(new FetchRefused('timeout', `no response within ${timeoutMs} ms`))
    }, timeoutMs)
  })
  try {
    return await Promise.race([fetchChain(url, deps, accept, controller.signal), deadline])
  } finally {
    clearTimeout(timer)
  }
}
