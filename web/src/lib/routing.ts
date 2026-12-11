import type { ProfileView } from './types'

export const VIEWS = ['applications', 'network', 'jobs', 'cvs', 'profile', 'settings', 'welcome'] as const
export type View = (typeof VIEWS)[number]

export interface Route {
  view: View
  section: string | null
  query?: string
}

export const DEFAULT_VIEW: View = 'applications'

/** Settings tabs before they followed the pages, mapped to the tab that holds their groups now. */
const RENAMED_SETTINGS_TABS: Readonly<Record<string, string>> = {
  applying: 'applications', form: 'applications', email: 'applications', find: 'jobs', cv: 'cvs',
}

/** Views whose hash carries a section after a slash, such as `#cvs/facts` or `#network/12`. */
const SECTIONED_VIEWS: readonly View[] = ['cvs', 'network', 'profile', 'settings']

const ALIASES = new Map([
  ['facts', 'cvs/facts'],
  ['skills', 'cvs/skills'],
  ['profile/facts', 'cvs/facts'],
  ['profile/skills', 'cvs/skills'],
  ...Object.entries(RENAMED_SETTINGS_TABS).map(([old, tab]) => [`settings/${old}`, `settings/${tab}`] as const),
])

export function routeFromHash(hash: string): Route {
  const [path = '', query = ''] = hash.replace(/^#/, '').split(/\?(.*)/s)
  const [name = '', ...rest] = (ALIASES.get(path) ?? path).split('/')
  if (!(VIEWS as readonly string[]).includes(name)) return { view: DEFAULT_VIEW, section: null }
  const view = name as View
  const section = SECTIONED_VIEWS.includes(view) && rest.join('/') ? rest.join('/') : null
  return section !== null && query !== '' ? { view, section, query } : { view, section }
}

export const viewFromHash = (hash: string): View => routeFromHash(hash).view

export const hashFor = ({ view, section, query }: Route): string =>
  `${section ? `#${view}/${section}` : `#${view}`}${section && query ? `?${query}` : ''}`

export function profileSection(section: string | null, slugs: readonly string[]): string {
  return section && slugs.includes(section) ? section : (slugs[0] ?? '')
}

export function needsWelcome(view: ProfileView): boolean {
  const titles = view.fields.target_titles
  return !view.fields.name && (!Array.isArray(titles) || titles.length === 0)
}

export function landingRoute(hash: string, profile: ProfileView | undefined): Route {
  const requested = routeFromHash(hash)
  if (requested.view === 'welcome' || !profile || !needsWelcome(profile)) return requested
  return { view: 'welcome', section: null }
}
