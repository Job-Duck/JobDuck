import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createApplication, listApplications, type ApplicationStatus } from '../src/engine/db/applications'
import { type Db, openDb } from '../src/engine/db/client'
import { type StageType, addStage } from '../src/engine/db/interviews'
import { type MailThreadVerdict, recordMailThreads } from '../src/engine/db/mail-threads'
import { migrate } from '../src/engine/db/migrate'
import { upsertPosting } from '../src/engine/db/postings'
import { MAX_PORT } from '../src/dashboard/server'
import { PRIVATE_DIR_MODE, dbPath } from '../src/engine/common/paths'
import { DEFAULT_DEV_API_PORT, DEFAULT_DEV_WEB_PORT } from './lib/dev-ports'

const root = resolve(import.meta.dir, '..')
const web = join(root, 'web')
const home = resolve(process.env.JOBDUCK_HOME ?? join(root, '.dev', 'home'))
const workspace = join(root, '.dev', 'workspace')

function port(name: string, fallback: number): number {
  const raw = process.env[name] ?? String(fallback)
  const value = Number(raw)
  if (!/^\d+$/.test(raw) || value < 1 || value > MAX_PORT) {
    console.error(`dev: invalid ${name}: ${raw}`)
    process.exit(1)
  }
  return value
}

const apiPort = port('JOBDUCK_DEV_API_PORT', DEFAULT_DEV_API_PORT)
const webPort = port('JOBDUCK_DEV_WEB_PORT', DEFAULT_DEV_WEB_PORT)
const apiUrl = `http://127.0.0.1:${apiPort}`
const webUrl = `http://127.0.0.1:${webPort}`

const EXAMPLE_CORP = 'Example Corp'

const SEED: { company: string; title: string; slug: string; location: string; status: ApplicationStatus }[] = [
  { company: 'Acme', title: 'Software Engineer', slug: 'acme-software-engineer', location: 'Remote', status: 'saved' },
  { company: 'Initech', title: 'Data Engineer', slug: 'initech-data-engineer', location: 'Austin', status: 'pending' },
  { company: EXAMPLE_CORP, title: 'Backend Developer', slug: 'example-corp-backend-developer', location: 'Springfield', status: 'applied' },
  { company: 'Globex', title: 'Platform Engineer', slug: 'globex-platform-engineer', location: 'Cypress Creek', status: 'interviewing' },
  { company: 'Contoso', title: 'Systems Engineer', slug: 'contoso-systems-engineer', location: 'Redmond', status: 'applied' },
]

const DEV_MAIL_ACCOUNT = 'you@example.com'

/** Interview rounds today, tomorrow and in 5 days, at a local wall-clock time. */
const ROUNDS: { company: string; stageType: StageType; days: number; time: string }[] = [
  { company: 'Globex', stageType: 'technical', days: 0, time: '15:00' },
  { company: EXAMPLE_CORP, stageType: 'phone_screen', days: 1, time: '10:30' },
  { company: 'Contoso', stageType: 'onsite', days: 5, time: '09:00' },
]

const pad = (value: number) => String(value).padStart(2, '0')

/** `time` on the local day `days` after today, without a zone, as an agent records a round. */
function localAt(days: number, time: string): string {
  const now = new Date()
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${time}`
}

type ThreadFields = Omit<MailThreadVerdict, 'thread_id' | 'latest_message_id' | 'body_read'>

/** The rounds, and one kept mail thread of each kind, so both Applications cards show. */
function seedInterviewsAndMail(db: Db, ids: Map<string, number>): void {
  const id = (company: string) => ids.get(company)!
  const rounds = new Map(ROUNDS.map((round) => [round.company, addStage(db, id(round.company), {
    kind: 'interviewing', stageType: round.stageType, scheduledAt: localAt(round.days, round.time), source: 'user',
  }).stage.id]))
  const thread = (threadId: string, fields: ThreadFields): MailThreadVerdict =>
    ({ thread_id: threadId, latest_message_id: `${threadId}-1`, body_read: true, ...fields })
  recordMailThreads(db, null, [
    thread('dev-offer-globex', { result: 'offers', application_id: id('Globex'), company: 'Globex' }),
    thread('dev-interview-example', {
      result: 'interviews', application_id: id(EXAMPLE_CORP), event_id: rounds.get(EXAMPLE_CORP), company: EXAMPLE_CORP,
    }),
    thread('dev-interview-acme', { result: 'interviews', application_id: id('Acme'), company: 'Acme' }),
    thread('dev-assessment-initech', { result: 'assessments', application_id: id('Initech'), company: 'Initech' }),
    thread('dev-recruiter-northwind', { result: 'recruiters', company: 'Northwind' }),
  ], new Date(), DEV_MAIL_ACCOUNT)
}

function seed(): void {
  const db = openDb(dbPath(home))
  try {
    migrate(db)
    if (listApplications(db).length > 0) return
    const ids = new Map<string, number>()
    for (const entry of SEED) {
      const posting = upsertPosting(db, {
        source: 'manual', url: `https://example.com/jobs/${entry.slug}`, title: entry.title, company: entry.company, location: entry.location,
      })
      const application = createApplication(db, {
        postingId: posting.id, status: entry.status, source: 'user', note: 'Placeholder application seeded by bun run dev',
        pendingReason: entry.status === 'pending' ? 'Placeholder: solve the CAPTCHA on the form, then tell the agent to continue.' : undefined,
      })
      ids.set(entry.company, application.id)
    }
    seedInterviewsAndMail(db, ids)
  } finally {
    db.close()
  }
}

mkdirSync(home, { recursive: true, mode: PRIVATE_DIR_MODE })
mkdirSync(workspace, { recursive: true })

for (const dir of [root, web]) {
  if (existsSync(join(dir, 'node_modules'))) continue
  const install = spawnSync('bun', ['install', '--frozen-lockfile'], { cwd: dir, stdio: 'inherit' })
  if (install.status !== 0) process.exit(install.status ?? 1)
}

seed()

const children: ChildProcess[] = [
  spawn('bun', ['--watch', 'run', 'src/cli/index.ts', 'dashboard', '--port', String(apiPort), '--no-open', '--workspace', workspace], {
    cwd: root, stdio: 'inherit', env: { ...process.env, JOBDUCK_HOME: home },
  }),
  spawn('bun', ['run', 'dev'], {
    cwd: web, stdio: 'inherit', env: { ...process.env, JOBDUCK_API_TARGET: apiUrl, JOBDUCK_DEV_WEB_PORT: String(webPort) },
  }),
]

console.log(`dev: web ${webUrl}  api ${apiUrl}  home ${home}`)

const STOP_GRACE_MS = 3000
let stopping = false
const alive = () => children.filter((child) => child.exitCode === null && child.signalCode === null)
const stopAll = (signal: NodeJS.Signals) => {
  for (const child of alive()) child.kill(signal)
  setTimeout(() => {
    for (const child of alive()) child.kill('SIGKILL')
  }, STOP_GRACE_MS).unref()
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopping = true
    stopAll(signal)
  })
}

const exits = children.map((child) => new Promise<number>((done) => {
  child.on('error', () => done(1))
  child.on('exit', (code) => done(code ?? 1))
}))

const first = await Promise.race(exits)
if (!stopping) stopAll('SIGTERM')
await Promise.all(exits)
process.exit(stopping ? 0 : first || 1)
