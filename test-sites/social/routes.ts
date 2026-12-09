import { HTTP_BAD_REQUEST, HTTP_FORBIDDEN, HTTP_METHOD_NOT_ALLOWED, HTTP_NOT_FOUND, HTTP_OK } from '../../src/engine/common/http-status'
import { RequestError, json } from '../server/respond'
import {
  CHECKPOINT_PATH, CONNECT_PATH, MESSAGES_PATH, NETWORK_PATH, SEARCH_PATH, checkpointPage, connectPage, escapeHtml, homePage,
  inboxPage, networkPage, profilePage, searchPage, threadPage,
} from './pages'
import { profilePath } from './sites'
import type { SocialSite } from './types'
import type { SocialWorld } from './world'

export const SOCIAL_API = 'social'
export const MAIL_API = 'mail'

const HTTP_SEE_OTHER = 303
const POST = 'POST'
const GET = 'GET'
const SENT_FLASH = 'sent'
const FLASHES: Record<string, string> = { invitation: 'Invitation sent.', message: 'Message sent.' }

const html = (body: string, status = HTTP_OK) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } })

const redirect = (location: string) => new Response(null, { status: HTTP_SEE_OTHER, headers: { Location: location } })

const notFoundPage = (text: string) => html(`<!doctype html><title>Not found</title><p>${escapeHtml(text)}</p>`, HTTP_NOT_FOUND)

async function formText(request: Request, field: string): Promise<string> {
  try {
    const value = (await request.formData()).get(field)
    return typeof value === 'string' ? value : ''
  } catch {
    throw new RequestError(HTTP_BAD_REQUEST, 'the request body must be form data')
  }
}

const flashOf = (request: Request) => FLASHES[new URL(request.url).searchParams.get(SENT_FLASH) ?? ''] ?? null

function attempt(send: () => unknown, onError: (error: RequestError) => Response, success: string): Response {
  try {
    send()
  } catch (error) {
    if (error instanceof RequestError) return onError(error)
    throw error
  }
  return redirect(success)
}

async function profileRoute(world: SocialWorld, request: Request, site: SocialSite, handle: string, action: string | undefined): Promise<Response> {
  const person = world.personByHandle(site, handle)
  if (!person) return notFoundPage(`No ${site.name} profile @${handle}`)
  const base = profilePath(site, person.profiles[site.id]!.handle)
  if (action === undefined && request.method === GET) return html(profilePage(world, site, person, flashOf(request)))
  if (action !== CONNECT_PATH || site.connectNoteLimit === undefined) return notFoundPage(`No page ${new URL(request.url).pathname}`)
  if (request.method === GET) return html(connectPage(world, site, person, null))
  if (request.method !== POST) throw new RequestError(HTTP_METHOD_NOT_ALLOWED, `${request.method} is not allowed here`)
  const note = await formText(request, 'note')
  return attempt(() => world.connect(site, handle, note), (error) => html(connectPage(world, site, person, error.message), error.status), `${base}?${SENT_FLASH}=invitation`)
}

async function messagesRoute(world: SocialWorld, request: Request, site: SocialSite, handle: string | undefined): Promise<Response> {
  if (handle === undefined) return html(inboxPage(world, site, world.conversations(site)))
  const person = world.personByHandle(site, handle)
  if (!person) return notFoundPage(`No ${site.name} profile @${handle}`)
  if (request.method === GET) return html(threadPage(world, site, world.conversation(site, person), flashOf(request)))
  if (request.method !== POST) throw new RequestError(HTTP_METHOD_NOT_ALLOWED, `${request.method} is not allowed here`)
  const text = await formText(request, 'text')
  const location = `/${site.id}/${MESSAGES_PATH}/${encodeURIComponent(person.profiles[site.id]!.handle)}`
  return attempt(() => world.message(site, handle, text), (error) => html(threadPage(world, site, world.conversation(site, person), error.message), error.status),
  `${location}?${SENT_FLASH}=message`)
}

function checkpointRoute(world: SocialWorld, request: Request, site: SocialSite, path: string[]): Response {
  if (path.length === 1 && path[0] === CHECKPOINT_PATH && request.method === POST) {
    world.passCheckpoint(site)
    return redirect(`/${site.id}/`)
  }
  world.showCheckpoint(site)
  return html(checkpointPage(world, site), request.method === GET ? HTTP_OK : HTTP_FORBIDDEN)
}

/** The page a successful send redirects to, which still confirms the send when that send armed the security check. */
function isSentConfirmation(world: SocialWorld, request: Request, site: SocialSite, path: string[]): boolean {
  const [section, handle, ...rest] = path
  const confirmable = section === site.profilePath || section === MESSAGES_PATH
  return request.method === GET && confirmable && handle !== undefined && rest.length === 0 && flashOf(request) !== null
    && world.checkpoint()?.shownAt === null
}

export async function handleSocialPage(world: SocialWorld, request: Request, site: SocialSite, path: string[]): Promise<Response> {
  if (world.checkpointActive(site) && !isSentConfirmation(world, request, site, path)) return checkpointRoute(world, request, site, path)
  const [section, rawHandle, action, ...extra] = path
  const handle = rawHandle === undefined ? undefined : decodeURIComponent(rawHandle)
  const readOnly = request.method === GET
  if (extra.length > 0) return notFoundPage(`No page ${new URL(request.url).pathname}`)
  if (section === undefined && readOnly) return html(homePage(world, site))
  if (section === SEARCH_PATH && handle === undefined && readOnly) {
    return html(searchPage(world, site, new URL(request.url).searchParams.get('q') ?? ''))
  }
  if (section === site.profilePath && handle !== undefined) return profileRoute(world, request, site, handle, action)
  if (section === MESSAGES_PATH && action === undefined) {
    if (handle === undefined && !readOnly) throw new RequestError(HTTP_METHOD_NOT_ALLOWED, `${request.method} is not allowed here`)
    return messagesRoute(world, request, site, handle)
  }
  if (section === NETWORK_PATH && handle === undefined && site.connectNoteLimit !== undefined && readOnly) {
    return html(networkPage(world, site))
  }
  if (!readOnly) throw new RequestError(HTTP_METHOD_NOT_ALLOWED, `${request.method} is not allowed on ${new URL(request.url).pathname}`)
  return notFoundPage(`No page ${new URL(request.url).pathname}`)
}

function requireMethod(request: Request, method: string): void {
  if (request.method !== method) {
    throw new RequestError(HTTP_METHOD_NOT_ALLOWED, `${request.method} is not allowed on ${new URL(request.url).pathname}`)
  }
}

async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    throw new RequestError(HTTP_BAD_REQUEST, 'the request body must be JSON')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new RequestError(HTTP_BAD_REQUEST, 'the request body must be a JSON object')
  }
  return body as Record<string, unknown>
}

function stringField(body: Record<string, unknown>, key: string, required: boolean): string | undefined {
  const value = body[key]
  if (value === undefined && !required) return undefined
  if (typeof value !== 'string') throw new RequestError(HTTP_BAD_REQUEST, `${key} must be a string`)
  return value
}

async function mailRoute(world: SocialWorld, request: Request, path: string[]): Promise<Response> {
  const [resource, id, ...extra] = path
  if (extra.length > 0) throw new RequestError(HTTP_NOT_FOUND, `no API route /api/${MAIL_API}/${path.join('/')}`)
  if (resource === 'threads' && id === undefined) {
    requireMethod(request, GET)
    return json({ threads: world.mailThreads(new URL(request.url).searchParams.get('q') ?? '') })
  }
  if (resource === 'sent' && id === undefined) {
    requireMethod(request, GET)
    return json({ messages: world.sentMail() })
  }
  if (resource === 'messages' && id !== undefined) {
    requireMethod(request, GET)
    const message = world.mailMessage(decodeURIComponent(id))
    if (!message) throw new RequestError(HTTP_NOT_FOUND, `no mail message ${id}`)
    return json({ message })
  }
  if (resource === 'messages') {
    requireMethod(request, POST)
    const body = await jsonBody(request)
    const threadId = stringField(body, 'threadId', false)
    const message = world.sendMail({
      to: stringField(body, 'to', true)!, subject: stringField(body, 'subject', true)!, body: stringField(body, 'body', true)!,
      ...(threadId === undefined ? {} : { threadId }),
    })
    return json({ message })
  }
  throw new RequestError(HTTP_NOT_FOUND, `no API route /api/${MAIL_API}/${path.join('/')}`)
}

export async function handleSocialApi(world: SocialWorld, request: Request, path: string[]): Promise<Response> {
  const [area, ...rest] = path
  if (area === MAIL_API) return mailRoute(world, request, rest)
  const route = rest.join('/')
  if (route === 'sites') {
    requireMethod(request, GET)
    return json({ sites: world.sites })
  }
  if (route === 'sent') {
    requireMethod(request, GET)
    return json({ sent: world.sent() })
  }
  if (route === 'replies') {
    requireMethod(request, POST)
    return json({ delivered: world.deliverReplies() })
  }
  throw new RequestError(HTTP_NOT_FOUND, `no API route /api/${path.join('/')}`)
}
