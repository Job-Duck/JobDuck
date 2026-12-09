import { DEFAULT_TEST_SITES_PORT } from '../../scripts/lib/dev-ports'
import { HTTP_INTERNAL_SERVER_ERROR, HTTP_METHOD_NOT_ALLOWED, HTTP_NOT_FOUND } from '../../src/engine/common/http-status'
import type { SubmissionStore } from '../engine/store'
import { MAIL_API, SOCIAL_API, type SocialWorld, handleSocialApi, handleSocialPage } from '../social'
import type { Account, Applicant, FlowSpec, Posting, SiteConfig } from '../engine/types'
import { type ApiContext, handleGlobalApi, handleSiteApi } from './api'
import { createApplicationBook } from './applications'
import { RequestError, jsonError } from './respond'
import { createSessions } from './sessions'
import { serveStatic } from './static'

export const TEST_SITES_HOST = '127.0.0.1'

export interface TestSitesServerOptions {
  sites: SiteConfig[]
  postings: Posting[]
  flowForPosting: (site: SiteConfig, posting: Posting) => FlowSpec | undefined
  applicant: Applicant
  resumeParse: Partial<Applicant>
  accounts: Account[]
  store: SubmissionStore
  publicDir: string
  social?: SocialWorld
  port?: number
  now?: () => number
}

export interface TestSitesServer {
  url: string
  port: number
  close(): Promise<void>
}

const sameAccount = (a: Account, b: Account) => a.siteId === b.siteId && a.employerId === b.employerId && a.email === b.email

function seedAccounts(store: SubmissionStore, accounts: Account[]): void {
  for (const account of accounts) {
    if (!store.accounts().some((existing) => sameAccount(existing, account))) store.addAccount(account)
  }
}

const API_SEGMENT = 'api'

async function route(ctx: ApiContext, publicDir: string, request: Request, social: SocialWorld | undefined): Promise<Response> {
  const segments = new URL(request.url).pathname.split('/').filter((segment) => segment !== '')
  const [first, second, ...rest] = segments
  if (social && first === API_SEGMENT && (second === SOCIAL_API || second === MAIL_API)) {
    return handleSocialApi(social, request, segments.slice(1))
  }
  if (first === API_SEGMENT) return handleGlobalApi(ctx, request, segments.slice(1))
  const socialSite = first === undefined ? undefined : social?.site(first)
  if (social && socialSite) return handleSocialPage(social, request, socialSite, segments.slice(1))
  const site = first === undefined ? undefined : ctx.sites.get(first)
  if (second === API_SEGMENT) {
    if (!site) return jsonError(HTTP_NOT_FOUND, `no site ${first}`)
    return handleSiteApi(ctx, request, site, rest)
  }
  if (request.method !== 'GET') return jsonError(HTTP_METHOD_NOT_ALLOWED, `${request.method} is not allowed on pages`)
  return serveStatic({ publicDir, segments, ...(site ? { siteId: site.id } : {}) })
}

export function createTestSitesServer(options: TestSitesServerOptions): TestSitesServer {
  const { store, accounts } = options
  seedAccounts(store, accounts)
  const ctx: ApiContext = {
    sites: new Map(options.sites.map((site) => [site.id, site])),
    postings: new Map(options.postings.map((posting) => [posting.id, posting])),
    flowForPosting: options.flowForPosting,
    applicant: options.applicant,
    resumeParse: options.resumeParse,
    store,
    sessions: createSessions(),
    book: createApplicationBook(),
    now: options.now ?? Date.now,
    seedAccounts: () => seedAccounts(store, accounts),
  }
  const server = Bun.serve({
    hostname: TEST_SITES_HOST,
    port: options.port ?? DEFAULT_TEST_SITES_PORT,
    async fetch(request) {
      try {
        return await route(ctx, options.publicDir, request, options.social)
      } catch (error) {
        if (error instanceof RequestError) return jsonError(error.status, error.message, error.details)
        return jsonError(HTTP_INTERNAL_SERVER_ERROR, error instanceof Error ? error.message : String(error))
      }
    },
  })
  const port = server.port ?? DEFAULT_TEST_SITES_PORT
  return { url: `http://${TEST_SITES_HOST}:${port}`, port, close: () => server.stop(true) }
}
