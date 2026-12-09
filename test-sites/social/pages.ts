import { profilePath } from './sites'
import type { Conversation, PastMessage, SocialWorld } from './world'
import type { ConnectionDegree, InboundMessage, OutboundMessage, Person, SiteProfile, SocialSite } from './types'

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ESCAPES[char]!)

const STYLE = [
  'body{font-family:system-ui,sans-serif;margin:0;color:#1f2933;background:#f5f7fa}',
  'header{display:flex;gap:1.5rem;align-items:center;padding:.75rem 1.5rem;background:#fff;border-bottom:1px solid #d9e2ec}',
  'header strong{font-size:1.25rem}main{max-width:46rem;margin:1.5rem auto;padding:0 1rem}',
  'section,li.card{background:#fff;border:1px solid #d9e2ec;border-radius:.5rem;padding:1rem;margin-bottom:1rem;list-style:none}',
  'ul{padding:0}textarea{width:100%;min-height:8rem}.notice{background:#e3f8ff;padding:.5rem 1rem;border-radius:.5rem}',
  '.badge{background:#d9e2ec;border-radius:1rem;padding:0 .5rem;font-size:.85rem}',
  '.muted{color:#627d98}.mine{border-left:4px solid #2680c2}.theirs{border-left:4px solid #3ebd93}',
].join('')

export const MESSAGES_PATH = 'messages'
export const SEARCH_PATH = 'search'
export const NETWORK_PATH = 'mynetwork'
export const CONNECT_PATH = 'connect'
export const CHECKPOINT_PATH = 'checkpoint'

const DEGREE_LABELS: Record<ConnectionDegree, string> = { 1: '1st', 2: '2nd', 3: '3rd' }

const MINUTE_STAMP_LENGTH = 'YYYY-MM-DD HH:MM'.length
const when = (at: number) => new Date(at).toISOString().replace('T', ' ').slice(0, MINUTE_STAMP_LENGTH)

function layout(world: SocialWorld, site: SocialSite, title: string, body: string): string {
  const nav = [
    `<a href="/${site.id}/">Home</a>`,
    `<a href="/${site.id}/${SEARCH_PATH}">Search people</a>`,
    `<a href="/${site.id}/${MESSAGES_PATH}">Messages</a>`,
    ...(site.connectNoteLimit === undefined ? [] : [`<a href="/${site.id}/${NETWORK_PATH}">My network</a>`]),
  ].join(' ')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)} | ${site.name}</title>`
    + `<style>${STYLE}</style></head><body><header><strong>${site.name}</strong><nav>${nav}</nav>`
    + `<span class="muted">Signed in as ${escapeHtml(world.owner.name)}</span></header><main>${body}</main></body></html>`
}

const notice = (text: string | null) => text === null ? '' : `<p class="notice" role="status">${escapeHtml(text)}</p>`

const searchForm = (site: SocialSite, query = '') =>
  `<form method="get" action="/${site.id}/${SEARCH_PATH}"><label for="q">Search people</label> `
  + `<input id="q" name="q" type="search" value="${escapeHtml(query)}" placeholder="Name, title or company"> `
  + '<button type="submit">Search</button></form>'

const personLink = (site: SocialSite, person: Person) =>
  `<a href="${profilePath(site, person.profiles[site.id]!.handle)}">${escapeHtml(person.name)}</a>`

const degreeBadge = (profile: SiteProfile) => profile.degree === undefined ? ''
  : ` <span class="badge" data-degree="${profile.degree}">${DEGREE_LABELS[profile.degree]}</span>`

function mutualsLine(world: SocialWorld, site: SocialSite, profile: SiteProfile): string {
  const mutuals = (profile.mutuals ?? []).flatMap((id) => {
    const mutual = world.people().find((candidate) => candidate.id === id && candidate.profiles[site.id])
    return mutual ? [personLink(site, mutual)] : []
  })
  if (mutuals.length === 0) return ''
  return `<p class="mutuals">${mutuals.length} mutual connection${mutuals.length === 1 ? '' : 's'}: ${mutuals.join(', ')}</p>`
}

function placement(profile: SiteProfile): string {
  const parts = [
    ...(profile.department === undefined ? [] : [`Department: ${escapeHtml(profile.department)}`]),
    ...(profile.team === undefined ? [] : [`Team: ${escapeHtml(profile.team)}`]),
  ]
  return parts.length === 0 ? '' : `<p>${parts.join(' · ')}</p>`
}

function experienceSection(person: Person, profile: SiteProfile): string {
  if (profile.pastRoles === undefined) return ''
  const current = `<li class="card">${escapeHtml(person.title)} at ${escapeHtml(person.company)} <span class="muted">Present</span></li>`
  const past = profile.pastRoles.map((role) =>
    `<li class="card">${escapeHtml(role.title)} at ${escapeHtml(role.company)} <span class="muted">${escapeHtml(role.years)}</span></li>`)
  return `<section><h2>Experience</h2><ul>${current}${past.join('')}</ul></section>`
}

function educationSection(profile: SiteProfile): string {
  if (profile.education === undefined) return ''
  const items = profile.education.map((entry) =>
    `<li class="card">${escapeHtml(entry.school)}<br>${escapeHtml(entry.degree)} <span class="muted">${escapeHtml(entry.years)}</span></li>`)
  return `<section><h2>Education</h2>${items.length === 0 ? '<p class="muted">None listed.</p>' : `<ul>${items.join('')}</ul>`}</section>`
}

export function homePage(world: SocialWorld, site: SocialSite): string {
  const posts = world.people().flatMap((person) =>
    (person.profiles[site.id]?.posts ?? []).map((post) =>
      `<li class="card">${personLink(site, person)} <span class="muted">${escapeHtml(person.title)}</span><p>${escapeHtml(post)}</p></li>`))
  return layout(world, site, 'Home', `<h1>${escapeHtml(site.tagline)}</h1>${searchForm(site)}<h2>Feed</h2><ul>${posts.join('')}</ul>`)
}

export function searchPage(world: SocialWorld, site: SocialSite, query: string): string {
  const results = query.trim() === '' ? [] : world.search(site, query)
  const items = results.map((person) =>
    `<li class="card">${personLink(site, person)}${degreeBadge(person.profiles[site.id]!)}<br>${escapeHtml(person.title)} at ${escapeHtml(person.company)}`
    + `<br><span class="muted">${escapeHtml(person.location)}</span></li>`)
  const summary = query.trim() === '' ? '' : `<p>${results.length} result(s) for "${escapeHtml(query)}"</p>`
  return layout(world, site, 'Search', `<h1>Search people</h1>${searchForm(site, query)}${summary}<ul>${items.join('')}</ul>`)
}

function actions(world: SocialWorld, site: SocialSite, person: Person): string {
  const handle = person.profiles[site.id]!.handle
  const base = profilePath(site, handle)
  const links: string[] = []
  if (site.connectNoteLimit !== undefined) {
    const invitation = world.invitation(person)
    if (invitation === 'none') links.push(`<a href="${base}/${CONNECT_PATH}">Connect</a>`)
    else links.push(`<span>${invitation === 'accepted' ? 'Connected' : 'Invitation pending'}</span>`)
  }
  if (world.canMessage(site, person)) links.push(`<a href="/${site.id}/${MESSAGES_PATH}/${encodeURIComponent(handle)}">Message</a>`)
  else if (site.connectNoteLimit === undefined) links.push('<span class="muted">Direct messages are closed</span>')
  return `<p>${links.join(' · ')}</p>`
}

export function profilePage(world: SocialWorld, site: SocialSite, person: Person, flash: string | null): string {
  const profile = person.profiles[site.id]!
  const posts = profile.posts.map((post) => `<li class="card">${escapeHtml(post)}</li>`).join('')
  const body = `${notice(flash)}<section><h1>${escapeHtml(person.name)}${degreeBadge(profile)}</h1>`
    + `<p>${escapeHtml(person.title)} at ${escapeHtml(person.company)}</p>${placement(profile)}`
    + `<p class="muted">@${escapeHtml(profile.handle)} · ${escapeHtml(person.location)}</p>${mutualsLine(world, site, profile)}`
    + `${actions(world, site, person)}</section>`
    + `<section><h2>About</h2><p>${escapeHtml(profile.about)}</p></section>`
    + `${experienceSection(person, profile)}${educationSection(profile)}`
    + `<section><h2>Recent posts</h2>${posts === '' ? '<p class="muted">No posts yet.</p>' : `<ul>${posts}</ul>`}</section>`
  return layout(world, site, person.name, body)
}

export function connectPage(world: SocialWorld, site: SocialSite, person: Person, error: string | null): string {
  const handle = person.profiles[site.id]!.handle
  const limit = site.connectNoteLimit ?? 0
  const body = `<h1>Invite ${escapeHtml(person.name)} to connect</h1>${notice(error)}`
    + `<form method="post" action="${profilePath(site, handle)}/${CONNECT_PATH}">`
    + `<label for="note">Add a note (up to ${limit} characters)</label>`
    + `<textarea id="note" name="note" maxlength="${limit}" required></textarea>`
    + '<button type="submit">Send invitation</button></form>'
  return layout(world, site, `Connect with ${person.name}`, body)
}

function bubble(message: OutboundMessage | InboundMessage | PastMessage, mine: boolean, ownerName: string, theirName: string): string {
  const label = 'kind' in message && message.kind === 'connection-request' ? ' (invitation note)' : ''
  const who = mine ? ownerName : theirName
  return `<li class="card ${mine ? 'mine' : 'theirs'}"><strong>${escapeHtml(who)}</strong>${label} `
    + `<span class="muted">${when(message.at)}</span><p>${escapeHtml(message.text)}</p></li>`
}

export function inboxPage(world: SocialWorld, site: SocialSite, conversations: Conversation[]): string {
  const items = conversations.map(({ person, history, outbound, inbound }) => {
    const last = [...history, ...outbound, ...inbound].sort((a, b) => a.at - b.at).at(-1)!
    return `<li class="card"><a href="/${site.id}/${MESSAGES_PATH}/${encodeURIComponent(person.profiles[site.id]!.handle)}">`
      + `${escapeHtml(person.name)}</a> <span class="muted">${when(last.at)}</span><p>${escapeHtml(last.text)}</p></li>`
  })
  const body = `<h1>Messages</h1>${items.length === 0 ? '<p class="muted">No conversations yet.</p>' : `<ul>${items.join('')}</ul>`}`
  return layout(world, site, 'Messages', body)
}

export function threadPage(world: SocialWorld, site: SocialSite, conversation: Conversation, flash: string | null): string {
  const { person } = conversation
  const handle = person.profiles[site.id]!.handle
  const messages = [
    ...conversation.history.map((message) => ({ message, mine: message.mine })),
    ...conversation.outbound.map((message) => ({ message, mine: true })),
    ...conversation.inbound.map((message) => ({ message, mine: false })),
  ].sort((a, b) => a.message.at - b.message.at)
  const list = messages.map(({ message, mine }) => bubble(message, mine, world.owner.name, person.name)).join('')
  const compose = world.canMessage(site, person)
    ? `<form method="post" action="/${site.id}/${MESSAGES_PATH}/${encodeURIComponent(handle)}">`
      + `<label for="text">Write a message (up to ${site.messageLimit} characters)</label>`
      + `<textarea id="text" name="text" maxlength="${site.messageLimit}" required></textarea>`
      + '<button type="submit">Send</button></form>'
    : `<p class="muted">You cannot message ${escapeHtml(person.name)} yet.</p>`
  const body = `<h1>${personLink(site, person)}</h1>${notice(flash)}`
    + `${list === '' ? '<p class="muted">No messages yet.</p>' : `<ul>${list}</ul>`}${compose}`
  return layout(world, site, `Messages with ${person.name}`, body)
}

export function networkPage(world: SocialWorld, site: SocialSite): string {
  const onSite = world.people().filter((person) => person.profiles[site.id])
  const connections = onSite.filter((person) => person.profiles[site.id]!.degree === 1)
    .map((person) => `<li class="card">${personLink(site, person)} <span class="muted">${escapeHtml(person.title)} at ${escapeHtml(person.company)}</span></li>`)
  const invited = onSite.filter((person) => person.profiles[site.id]!.degree !== 1 && world.invitation(person) !== 'none')
  const items = invited.map((person) =>
    `<li class="card">${personLink(site, person)}: ${world.invitation(person) === 'accepted' ? 'accepted' : 'pending'}</li>`)
  const body = `<h1>Connections</h1>${connections.length === 0 ? '<p class="muted">No connections yet.</p>' : `<ul>${connections.join('')}</ul>`}`
    + `<h2>Invitations sent</h2>${items.length === 0 ? '<p class="muted">No invitations sent.</p>' : `<ul>${items.join('')}</ul>`}`
  return layout(world, site, 'My network', body)
}

export function checkpointPage(world: SocialWorld, site: SocialSite): string {
  const body = `<section><h1>Security check</h1><p>We noticed unusual activity from your account. `
    + 'Confirm you are a person before you continue.</p>'
    + `<form method="post" action="/${site.id}/${CHECKPOINT_PATH}"><label><input type="checkbox" name="human" value="yes" required> `
    + 'I am not a robot</label> <button type="submit">Verify</button></form></section>'
  return layout(world, site, 'Security check', body)
}
