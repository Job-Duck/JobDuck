import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { type IncomingMessage, type ServerResponse, createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { DASHBOARD, DASHBOARD_FILES } from './assets'
import { BYTES_PER_MIB } from '../engine/common/bytes'
import type { Env } from '../engine/common/deps'
import { errorMessage } from '../engine/common/errors'
import { openDb } from '../engine/db/client'
import { importLegacyProfile } from '../engine/db/profile-migration'
import { migrate } from '../engine/db/migrate'
import {
  HTTP_BAD_REQUEST, HTTP_CONFLICT, HTTP_FORBIDDEN, HTTP_INTERNAL_SERVER_ERROR, HTTP_METHOD_NOT_ALLOWED, HTTP_NOT_FOUND, HTTP_OK,
  HTTP_PAYLOAD_TOO_LARGE,
} from '../engine/common/http-status'
import { dbPath, ensureHome, jobduckHome, settingsPath } from '../engine/common/paths'
import type { Db } from '../engine/db/client'
import { readProfile } from '../engine/db/profile-store'
import { hostDirectory } from '../engine/common/host-directory'
import { readStoredSettings } from '../engine/settings/settings'
import {
  AGENT_PATH, AGENT_SESSIONS_PATH, AUGMENT_PATH, RESUME_COMMAND_PATH, runChoiceHeaders, type Agent, type AgentEvent,
  type AgentOptions, type RunChoice, createAgent, parseAugmentBody,
} from './agent'
import { type AugmentContext, augmentPrompt } from './augment-prompt'
import {
  CV_AGENT_PATH, CV_MODULE_OFF_MESSAGE, type CvAgentContext, type CvAgentEvent, type CvAgentRequest, cvAgentPrompt, cvAgentTurn,
  cvResult, parseCvAgentBody,
} from './cv-agent-prompt'
import { defaultCvId, getBaseCvId, getCv, listCvs } from '../engine/db/cvs'
import { getPosting } from '../engine/db/postings'
import { CURRENT_CV_ID } from '../engine/cv/view'
import { ApiError, BODY_LIMITS, InlineFile, errorBody, handleApi } from './api'
import { type LaunchExec, launchDetached } from './reveal'
import { MAIL_SORT_LOG_PATH, MAIL_SORT_PATH, type MailSortOptions, createMailSorter } from './mail-sort'
import { workspaceOf } from '../engine/onboarding/status'

export const DASHBOARD_HOST = '127.0.0.1'
export const DASHBOARD_HEADER = 'x-jobduck-dashboard'
export const MAX_BODY_BYTES = BYTES_PER_MIB
export const DEFAULT_PORT = 4848
export const MAX_PORT = 65535

export interface DashboardOptions extends Pick<Env, 'platform'> {
  home?: string
  workspace?: string
  port?: number
  open?: boolean
  view?: DashboardView
  out?: (line: string) => void
  agent?: AgentOptions
  exec?: LaunchExec
  /** Runs the agent host for Sort Mail; defaults to spawning the real host. */
  mailSort?: MailSortOptions
}

export const DASHBOARD_VIEWS = ['applications', 'network', 'cvs', 'profile', 'facts', 'settings', 'welcome'] as const
export type DashboardView = (typeof DASHBOARD_VIEWS)[number]

export const pageUrl = (origin: string, view?: DashboardView) => (view ? `${origin}/#${view}` : origin)

export interface Dashboard {
  url: string
  host: string
  port: number
  close(): Promise<void>
}

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store',
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
}

const contentType = (file: string) => CONTENT_TYPES[file.slice(file.lastIndexOf('.'))]!

const ASSETS: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: contentType('index.html') },
  ...Object.fromEntries([...Object.keys(DASHBOARD), ...Object.keys(DASHBOARD_FILES)]
    .map((name) => [`/${name}`, { file: name, type: contentType(name) }])),
}

const assetBody = async (file: string): Promise<string | Buffer> => {
  const binary = DASHBOARD_FILES[file]
  return binary ? Buffer.from(await Bun.file(binary).arrayBuffer()) : DASHBOARD[file]!
}

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

function send(res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type })
  res.end(body)
}

const sendJson = (res: ServerResponse, status: number, body: unknown) =>
  send(res, status, 'application/json; charset=utf-8', JSON.stringify(body))

function sendInlineFile(res: ServerResponse, file: InlineFile): void {
  let body: Buffer
  try {
    body = readFileSync(file.path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return sendJson(res, HTTP_NOT_FOUND, { error: `the file is missing; expected ${file.path}` })
  }
  res.writeHead(HTTP_OK, {
    ...SECURITY_HEADERS,
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Type': file.type,
    'Content-Disposition': `inline; filename="${file.name}"`,
    'Content-Length': body.byteLength,
  })
  res.end(body)
}

const methodNotAllowed = (res: ServerResponse) => sendJson(res, HTTP_METHOD_NOT_ALLOWED, { error: 'method not allowed' })

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        reject(new ApiError(HTTP_PAYLOAD_TOO_LARGE, `request body exceeds ${limit} bytes`))
        req.removeAllListeners('data')
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function parseJson(raw: string): unknown {
  if (raw.trim() === '') return undefined
  try {
    return JSON.parse(raw)
  } catch {
    throw new ApiError(HTTP_BAD_REQUEST, 'request body is not valid JSON')
  }
}

const TERMINAL_EVENTS = new Set<AgentEvent['type']>(['done', 'error'])

function augmentContext(db: Db, home: string): AugmentContext {
  const { settings } = readStoredSettings(settingsPath(home))
  return {
    experience: readProfile(db).profile.experience,
    cvEnabled: settings.modules.cv,
    augmentSkillsEnabled: settings.cv.augment_skills,
  }
}

function savedRunChoice(home: string): RunChoice {
  const { model, effort } = readStoredSettings(settingsPath(home)).settings.agent.augment
  return { model, effort }
}

type StreamEmit<E> = (event: E) => void

/** Keeps the request open until the run ends, streams each event as an SSE frame, and aborts the run when the client leaves. */
async function streamRun<E extends { type: string }>(
  req: IncomingMessage, res: ServerResponse, headers: Record<string, string>,
  run: (emit: StreamEmit<E>, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  res.writeHead(HTTP_OK, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive', ...headers })
  res.flushHeaders()
  const controller = new AbortController()
  const abort = () => {
    if (!res.writableEnded) controller.abort()
  }
  res.on('close', abort)
  req.socket.on('close', abort)
  try {
    await run((event) => {
      if (res.writableEnded || controller.signal.aborted) return
      res.write(`data: ${JSON.stringify(event)}\n\n`)
      if (TERMINAL_EVENTS.has(event.type as AgentEvent['type'])) res.end()
    }, controller.signal)
  } finally {
    req.socket.off('close', abort)
    if (!res.writableEnded) res.end()
    req.destroy()
  }
}

/** Bun 1.3 unhooks client-abort detection when a fully read request auto-destroys, so keep it open until the turn ends. */
const keepRequestOpen = (req: IncomingMessage) => {
  (req as unknown as { _readableState: { autoDestroy: boolean } })._readableState.autoDestroy = false
}

async function streamAugment(
  req: IncomingMessage, res: ServerResponse, agent: Agent, home: string, context: () => AugmentContext,
): Promise<void> {
  keepRequestOpen(req)
  const request = parseAugmentBody(parseJson(await readBody(req, MAX_BODY_BYTES)))
  const choice = agent.runChoice(request, savedRunChoice(home))
  const turn = { ...augmentPrompt(request, context), ...choice }
  if (agent.busy) return sendJson(res, HTTP_CONFLICT, { error: 'an agent turn is already running' })
  await streamRun<AgentEvent>(req, res, runChoiceHeaders(choice),
    (emit, signal) => agent.run(turn, emit, signal))
}

const newestCvId = (db: Db) => listCvs(db).reduce((newest, cv) => Math.max(newest, cv.id), 0)

/** The saved CV a run starts from: the one named for a polish, else the Base CV, else the Current Profile sealed now. */
function cvRunContext(db: Db, home: string, request: CvAgentRequest): CvAgentContext {
  const { settings } = readStoredSettings(settingsPath(home))
  if (!settings.modules.cv) throw new ApiError(HTTP_BAD_REQUEST, CV_MODULE_OFF_MESSAGE)
  const posting = request.mode === 'tailor' ? getPosting(db, request.postingId) : undefined
  if (request.mode === 'tailor' && !posting) throw new ApiError(HTTP_NOT_FOUND, `posting ${request.postingId} not found`)
  const requested = request.mode === 'polish' ? request.cvId : getBaseCvId(db) ?? CURRENT_CV_ID
  if (typeof requested === 'number' && !getCv(db, requested)) throw new ApiError(HTTP_NOT_FOUND, `CV ${requested} not found`)
  const cv = getCv(db, requested === CURRENT_CV_ID ? defaultCvId(db) : requested)!
  return {
    source: { id: cv.id, label: cv.label, base: cv.is_base },
    pageLimit: settings.cv.page_limit,
    ...(posting
      ? { posting: { id: posting.id, title: posting.title, company: posting.company, location: posting.location, description: posting.description } }
      : {}),
  }
}

async function streamCvAgent(req: IncomingMessage, res: ServerResponse, agent: Agent, db: Db, home: string): Promise<void> {
  keepRequestOpen(req)
  const request = parseCvAgentBody(parseJson(await readBody(req, MAX_BODY_BYTES)))
  const context = cvRunContext(db, home, request)
  if (agent.busy) return sendJson(res, HTTP_CONFLICT, { error: 'an agent turn is already running' })
  const turn = cvAgentTurn(cvAgentPrompt(request, context))
  const run = { newerThan: newestCvId(db), parentId: context.source.id, ...(context.posting ? { postingId: context.posting.id } : {}) }
  await streamRun<CvAgentEvent>(req, res, {}, async (emit, signal) => {
    let lastMessage = ''
    await agent.runSession(turn, (event) => {
      if (event.type === 'tool') lastMessage = ''
      if (event.type === 'text') lastMessage += event.text
      if (event.type === 'done') emit(cvResult(listCvs(db), run, lastMessage))
      emit(event)
    }, signal)
  })
}

const AGENT_PATHS = new Set([AGENT_PATH, AUGMENT_PATH, CV_AGENT_PATH, AGENT_SESSIONS_PATH, RESUME_COMMAND_PATH])

function handleAgent(
  req: IncomingMessage, res: ServerResponse, method: string, url: URL, agent: Agent, db: Db, home: string,
): Promise<void> | void {
  if (url.pathname === AUGMENT_PATH) {
    return method === 'POST' ? streamAugment(req, res, agent, home, () => augmentContext(db, home)) : methodNotAllowed(res)
  }
  if (url.pathname === CV_AGENT_PATH) return method === 'POST' ? streamCvAgent(req, res, agent, db, home) : methodNotAllowed(res)
  if (method !== 'GET') return methodNotAllowed(res)
  if (url.pathname === AGENT_SESSIONS_PATH) return sendJson(res, HTTP_OK, { sessions: agent.listSessions() })
  if (url.pathname === RESUME_COMMAND_PATH) return sendJson(res, HTTP_OK, { command: agent.resumeCommand(url.searchParams.get('sessionId')) })
  return sendJson(res, HTTP_OK, {
    ...agent.status(),
    hosts: hostDirectory().hosts,
    augment: agent.runChoice({}, savedRunChoice(home)),
  })
}

export function openBrowser(url: string, onError: () => void = () => undefined): void {
  const [command, args] = process.platform === 'darwin'
    ? ['open', [url]]
    : process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : ['xdg-open', [url]]
  const child = spawn(command, args as string[], { detached: true, stdio: 'ignore' })
  child.on('error', onError)
  child.unref()
}

export async function startDashboard(options: DashboardOptions = {}): Promise<Dashboard> {
  const home = options.home ?? jobduckHome(options.workspace)
  const out = options.out ?? ((line: string) => console.log(line))
  const assets = Object.fromEntries(await Promise.all(Object.entries(ASSETS)
    .map(async ([path, asset]) => [path, { type: asset.type, body: await assetBody(asset.file) }] as const)))

  ensureHome(home)
  const db = openDb(dbPath(home))
  migrate(db)
  importLegacyProfile(db, home)
  const agent = createAgent({ workspace: options.workspace ?? process.cwd(), options: options.agent })
  const mailSorter = createMailSorter({ db, home, workspace: options.workspace ?? workspaceOf(home), options: options.mailSort, out })

  let origin = ''
  let allowedHosts = new Set<string>()
  let allowedOrigins = new Set<string>()

  const server = createServer(async (req, res) => {
    try {
      const method = req.method ?? 'GET'
      if (!allowedHosts.has((req.headers.host ?? '').toLowerCase())) {
        sendJson(res, HTTP_FORBIDDEN, { error: 'forbidden host' })
        return
      }
      const url = new URL(req.url ?? '/', origin)
      if (!url.pathname.startsWith('/api/')) {
        const asset = assets[url.pathname]
        if (!asset) return sendJson(res, HTTP_NOT_FOUND, { error: 'not found' })
        if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res)
        return send(res, HTTP_OK, asset.type, method === 'HEAD' ? '' : asset.body)
      }
      if (MUTATIONS.has(method)) {
        if (req.headers[DASHBOARD_HEADER] !== '1') return sendJson(res, HTTP_FORBIDDEN, { error: 'missing X-JobDuck-Dashboard header' })
        const requestOrigin = req.headers.origin
        if (requestOrigin !== undefined && !allowedOrigins.has(requestOrigin)) return sendJson(res, HTTP_FORBIDDEN, { error: 'cross-origin request refused' })
      }
      if (AGENT_PATHS.has(url.pathname)) return await handleAgent(req, res, method, url, agent, db, home)
      if (url.pathname === MAIL_SORT_PATH) {
        if (method !== 'GET' && method !== 'POST') return methodNotAllowed(res)
        const result = method === 'POST' ? mailSorter.start() : mailSorter.view()
        return sendJson(res, result.status, result.body)
      }
      if (url.pathname === MAIL_SORT_LOG_PATH) {
        if (method !== 'GET') return methodNotAllowed(res)
        const result = mailSorter.log(url.searchParams.get('limit'))
        return sendJson(res, result.status, result.body)
      }
      const limit = BODY_LIMITS[url.pathname] ?? MAX_BODY_BYTES
      const body = MUTATIONS.has(method) ? parseJson(await readBody(req, limit)) : undefined
      const result = handleApi(
        { db, home, workspace: options.workspace, launch: options.exec ?? launchDetached, platform: options.platform },
        { method, path: url.pathname, query: url.searchParams, body },
      )
      if (result.body instanceof InlineFile) return sendInlineFile(res, result.body)
      sendJson(res, result.status, result.body)
    } catch (error) {
      if (error instanceof ApiError) return sendJson(res, error.status, errorBody(error))
      sendJson(res, HTTP_INTERNAL_SERVER_ERROR, { error: errorMessage(error) })
    }
  })

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(options.port ?? DEFAULT_PORT, DASHBOARD_HOST, () => {
        server.off('error', reject)
        resolve()
      })
    })
  } catch (error) {
    db.close()
    throw error
  }

  const address = server.address() as AddressInfo
  origin = `http://${DASHBOARD_HOST}:${address.port}`
  allowedHosts = new Set([`${DASHBOARD_HOST}:${address.port}`, `localhost:${address.port}`])
  allowedOrigins = new Set([...allowedHosts].map(host => `http://${host}`))
  const page = pageUrl(origin, options.view)
  if (options.open ?? true) openBrowser(page, () => out(`Could not open a browser; visit ${page}`))

  let closed = false
  return {
    url: origin,
    host: address.address,
    port: address.port,
    close: () => new Promise<void>((resolve) => {
      if (closed) return resolve()
      closed = true
      agent.stop()
      server.close(() => {
        void mailSorter.stop().then(() => {
          db.close()
          resolve()
        })
      })
      server.closeAllConnections?.()
    }),
  }
}
