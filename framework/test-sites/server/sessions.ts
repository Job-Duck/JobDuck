import { randomUUID } from 'node:crypto'

export const SESSION_COOKIE = 'test_site_session'

export interface Session {
  siteId: string
  email: string
}

export interface Sessions {
  read(request: Request, siteId: string): Session | undefined
  signIn(siteId: string, email: string): string
  signOut(request: Request, siteId: string): string
}

const cookieAttributes = (siteId: string) => `Path=/${siteId}; HttpOnly; SameSite=Lax`

export function readCookie(request: Request, name: string): string | undefined {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const separator = part.indexOf('=')
    if (separator !== -1 && part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim()
  }
  return undefined
}

export function createSessions(): Sessions {
  const sessions = new Map<string, Session>()
  const tokenFor = (request: Request, siteId: string) => {
    const token = readCookie(request, SESSION_COOKIE)
    return token !== undefined && sessions.get(token)?.siteId === siteId ? token : undefined
  }
  return {
    read(request, siteId) {
      const token = tokenFor(request, siteId)
      return token === undefined ? undefined : sessions.get(token)
    },
    signIn(siteId, email) {
      const token = randomUUID()
      sessions.set(token, { siteId, email })
      return `${SESSION_COOKIE}=${token}; ${cookieAttributes(siteId)}`
    },
    signOut(request, siteId) {
      const token = tokenFor(request, siteId)
      if (token !== undefined) sessions.delete(token)
      return `${SESSION_COOKIE}=; ${cookieAttributes(siteId)}; Max-Age=0`
    },
  }
}
