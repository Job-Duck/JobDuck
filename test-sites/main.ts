import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DEFAULT_TEST_SITES_PORT } from '../scripts/lib/dev-ports'
import { MAX_PORT } from '../src/dashboard/server'
import { PRIVATE_DIR_MODE } from '../src/engine/common/paths'
import { APPLICANT, RESUME_PARSE, TEST_ACCOUNT } from './data/applicant'
import { hashPassword } from './engine/flow'
import { type SubmissionStore, createJsonFileStore } from './engine/store'
import type { Account, SiteConfig } from './engine/types'
import { POSTINGS, SITES, flowForPosting } from './sites'
import { type TestSitesServer, createTestSitesServer } from './server'

const root = resolve(import.meta.dir, '..')
export const TEST_SITES_PUBLIC_DIR = join(import.meta.dir, 'public')
export const TEST_SITES_STORE_PATH = join(root, '.dev', 'test-sites', 'store.json')
const PORT_ENV = 'JOBDUCK_TEST_SITES_PORT'
const NO_BUILD_FLAG = '--no-build'

export interface RegistryServerOptions {
  store: SubmissionStore
  publicDir: string
  port?: number
  now?: () => number
}

export const needsSignIn = (site: SiteConfig) =>
  (site.board !== undefined && site.board.signIn !== 'none')
  || site.flows.some((flow) => flow.steps.some((step) => step.gate === 'sign-in'))

export function testAccounts(): Account[] {
  const passwordHash = hashPassword(TEST_ACCOUNT.password)
  return SITES.filter(needsSignIn).map((site) => ({ siteId: site.id, email: TEST_ACCOUNT.email, passwordHash }))
}

export function createRegistryServer(options: RegistryServerOptions): TestSitesServer {
  return createTestSitesServer({
    sites: SITES,
    postings: POSTINGS,
    flowForPosting,
    applicant: APPLICANT,
    resumeParse: RESUME_PARSE,
    accounts: testAccounts(),
    ...options,
  })
}

function portFromEnv(): number {
  const raw = process.env[PORT_ENV] ?? String(DEFAULT_TEST_SITES_PORT)
  const value = Number(raw)
  if (!/^\d+$/.test(raw) || value < 1 || value > MAX_PORT) {
    console.error(`test-sites: invalid ${PORT_ENV}: ${raw}`)
    process.exit(1)
  }
  return value
}

export function buildClientIfMissing(skip = process.argv.includes(NO_BUILD_FLAG)): void {
  if (skip || existsSync(join(TEST_SITES_PUBLIC_DIR, 'index.html'))) return
  console.log(`test-sites: building the client (skip with ${NO_BUILD_FLAG})`)
  const build = spawnSync('bun', ['run', 'build:test-sites'], { cwd: join(root, 'web'), stdio: 'inherit' })
  if (build.status !== 0) process.exit(build.status ?? 1)
}

if (import.meta.main) {
  const port = portFromEnv()
  buildClientIfMissing()
  mkdirSync(dirname(TEST_SITES_STORE_PATH), { recursive: true, mode: PRIVATE_DIR_MODE })
  const server = createRegistryServer({ store: createJsonFileStore(TEST_SITES_STORE_PATH), publicDir: TEST_SITES_PUBLIC_DIR, port })
  console.log(`test-sites: ${server.url}  store ${TEST_SITES_STORE_PATH}`)
  const nameWidth = Math.max(...SITES.map((site) => site.name.length))
  for (const site of SITES) console.log(`  ${site.name.padEnd(nameWidth)}  ${server.url}/${site.id}/`)
}
