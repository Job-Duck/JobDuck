import { STABLE_BINARY } from '../common/binary'
import type { FetchLike } from '../common/fetch'
import { HTTP_CLIENT_ERROR_MIN, HTTP_REDIRECT_MIN } from '../common/http-status'
import { ReleaseError } from './error'
import { type Channel, channelOf, compareVersions, parseVersion, tagOfVersion, versionOfTag } from './version'

export const RELEASE_REPO = 'Job-Duck/JobDuck'
export const GITHUB_API = 'https://api.github.com'
export const DEV_TAG = 'dev-latest'
export const BRANCH_TAG_PREFIX = 'branch-'

const GITHUB_JSON = 'application/vnd.github+json'
const BINARY_DOWNLOAD = 'application/octet-stream'
const HTTPS = 'https:'
const GITHUB_HOST = 'github.com'
const GITHUB_SUBDOMAIN_SUFFIX = '.github.com'
const GITHUB_CONTENT_SUFFIX = '.githubusercontent.com'
const MAX_REDIRECTS = 5
const RELEASE_LIST_SIZE = 30

export interface ReleaseAsset {
  name: string
  browser_download_url: string
}

export interface Release {
  tag_name: string
  name?: string | null
  draft?: boolean
  assets: ReleaseAsset[]
}

export interface FoundRelease {
  release: Release
  version: string
}

export interface GithubClient {
  fetch: FetchLike
  userAgent: string
}

export const userAgentFor = (version: string): string => `${STABLE_BINARY}/${version}`

export function isGithubHost(url: URL): boolean {
  const host = url.hostname.toLowerCase()
  return url.protocol === HTTPS && (
    host === GITHUB_HOST || host.endsWith(GITHUB_SUBDOMAIN_SUFFIX) || host.endsWith(GITHUB_CONTENT_SUFFIX)
  )
}

async function request(fetch: FetchLike, url: string, headers: Record<string, string>): Promise<Response> {
  let current = new URL(url)
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isGithubHost(current)) throw new ReleaseError(`refusing to fetch from ${current.hostname}`)
    const res = await fetch(current.toString(), { headers, redirect: 'manual' })
    if (res.status < HTTP_REDIRECT_MIN || res.status >= HTTP_CLIENT_ERROR_MIN) return res
    const location = res.headers.get('location')
    if (!location) throw new ReleaseError(`redirect without a location from ${current.hostname}`)
    current = new URL(location, current)
  }
  throw new ReleaseError('too many redirects')
}

async function fetchOk(fetch: FetchLike, url: string, headers: Record<string, string>, what: string): Promise<Response> {
  const res = await request(fetch, url, headers)
  if (!res.ok) throw new ReleaseError(`${what}: HTTP ${res.status}`)
  return res
}

export function downloadAsset(client: GithubClient, asset: ReleaseAsset, what: string): Promise<Response> {
  return fetchOk(client.fetch, asset.browser_download_url, { Accept: BINARY_DOWNLOAD, 'User-Agent': client.userAgent }, what)
}

function toRelease(raw: unknown): Release {
  const release = raw as Partial<Release>
  if (typeof release?.tag_name !== 'string' || !Array.isArray(release.assets)) {
    throw new ReleaseError('release response is missing tag_name or assets')
  }
  return { tag_name: release.tag_name, name: release.name, draft: release.draft, assets: release.assets }
}

async function getReleases(client: GithubClient, path: string, what: string): Promise<unknown> {
  const res = await fetchOk(client.fetch, `${GITHUB_API}/repos/${RELEASE_REPO}/${path}`, {
    Accept: GITHUB_JSON,
    'User-Agent': client.userAgent,
  }, what)
  return res.json()
}

const getTaggedRelease = async (client: GithubClient, tag: string, what: string): Promise<Release> =>
  toRelease(await getReleases(client, `releases/tags/${tag}`, what))

const titleVersion = (release: Release): string => versionOfTag(release.name?.trim() ?? '')

export async function findTitledRelease(client: GithubClient, tag: string, what: string): Promise<FoundRelease> {
  const release = await getTaggedRelease(client, tag, what)
  const version = titleVersion(release)
  if (!parseVersion(version)) throw new ReleaseError(`the ${tag} release is not titled with a version`)
  return { release, version }
}

export async function findRelease(client: GithubClient, version: string | undefined, channel: Channel): Promise<FoundRelease> {
  if (version) {
    const tag = tagOfVersion(version)
    const release = await getTaggedRelease(client, tag, `release ${tag}`)
    return { release, version: versionOfTag(release.tag_name) }
  }
  if (channel === 'stable') {
    const release = toRelease(await getReleases(client, 'releases/latest', 'latest release'))
    return { release, version: versionOfTag(release.tag_name) }
  }
  if (channel === 'dev') {
    const release = await getTaggedRelease(client, DEV_TAG, 'dev build')
    const name = titleVersion(release)
    if (channelOf(name) !== 'dev') throw new ReleaseError(`the ${DEV_TAG} release is not titled with a dev version`)
    return { release, version: name }
  }
  const list = await getReleases(client, `releases?per_page=${RELEASE_LIST_SIZE}`, 'release list')
  if (!Array.isArray(list)) throw new ReleaseError('release list response is not a list')
  let best: FoundRelease | undefined
  for (const raw of list) {
    const release = toRelease(raw)
    const candidate = versionOfTag(release.tag_name)
    if (release.draft || !parseVersion(candidate) || channelOf(candidate) === 'dev') continue
    if (!best || compareVersions(candidate, best.version) > 0) best = { release, version: candidate }
  }
  if (!best) throw new ReleaseError('no stable or rc release found')
  return best
}
