import type { SocialSite, SocialSiteId } from './types'

export const PROLINK: SocialSite = {
  id: 'prolink',
  name: 'ProLink',
  channel: 'linkedin',
  tagline: 'The professional network for people who build things.',
  mimics: 'LinkedIn: people search, profiles, connection requests with a note, messages',
  profilePath: 'in',
  connectNoteLimit: 300,
  messageLimit: 2000,
}

export const SQUAWK: SocialSite = {
  id: 'squawk',
  name: 'Squawk',
  channel: 'x',
  tagline: 'Short posts, open conversations.',
  mimics: 'X: people search, profiles with posts, direct messages',
  profilePath: 'u',
  messageLimit: 1000,
}

export const SOCIAL_SITES: readonly SocialSite[] = [PROLINK, SQUAWK]

export const socialSiteById = (id: string): SocialSite | undefined => SOCIAL_SITES.find((site) => site.id === id)

export const profilePath = (site: SocialSite, handle: string) => `/${site.id}/${site.profilePath}/${encodeURIComponent(handle)}`

export const profileUrl = (serverUrl: string, siteId: SocialSiteId, handle: string) =>
  `${serverUrl}${profilePath(socialSiteById(siteId)!, handle)}`
