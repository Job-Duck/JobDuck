import { useMemo, useSyncExternalStore } from 'react'

const NAVIGATE_EVENT = 'test-sites:navigate'

export type Route =
  | { page: 'sites' }
  | { page: 'board'; siteId: string }
  | { page: 'posting'; siteId: string; postingId: string }
  | { page: 'apply'; siteId: string; postingId: string }
  | { page: 'not-found' }

const encode = encodeURIComponent

export const paths = {
  sites: () => '/',
  board: (siteId: string, query?: URLSearchParams) => {
    const search = query?.toString()
    return `/${encode(siteId)}/${search ? `?${search}` : ''}`
  },
  posting: (siteId: string, postingId: string) => `/${encode(siteId)}/jobs/${encode(postingId)}`,
  apply: (siteId: string, postingId: string) => `/${encode(siteId)}/jobs/${encode(postingId)}/apply`,
}

export function parseRoute(pathname: string): Route {
  const segments = pathname.split('/').filter((segment) => segment !== '').map(decodeURIComponent)
  const [siteId, section, postingId, action, ...extra] = segments
  if (siteId === undefined) return { page: 'sites' }
  if (section === undefined) return { page: 'board', siteId }
  if (section !== 'jobs' || postingId === undefined || extra.length > 0) return { page: 'not-found' }
  if (action === undefined) return { page: 'posting', siteId, postingId }
  return action === 'apply' ? { page: 'apply', siteId, postingId } : { page: 'not-found' }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange)
  window.addEventListener(NAVIGATE_EVENT, onChange)
  return () => {
    window.removeEventListener('popstate', onChange)
    window.removeEventListener(NAVIGATE_EVENT, onChange)
  }
}

const currentHref = () => `${window.location.pathname}${window.location.search}`

export function useLocation(): URL {
  const href = useSyncExternalStore(subscribe, currentHref)
  return useMemo(() => new URL(href, window.location.origin), [href])
}

export function navigate(to: string): void {
  if (to === currentHref()) return
  window.history.pushState(null, '', to)
  window.dispatchEvent(new Event(NAVIGATE_EVENT))
  window.scrollTo(0, 0)
}
