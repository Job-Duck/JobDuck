import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { type Json, type Sandbox, migratedDb, sandbox } from './helpers'
import { handleApi } from '../src/dashboard/api'
import { type Dashboard, DASHBOARD_VIEWS, startDashboard } from '../src/dashboard/server'
import type { Db } from '../src/engine/db/client'
import { createApplication, updateApplicationFields } from '../src/engine/db/applications'
import { upsertPosting } from '../src/engine/db/postings'
import {
  CONTACT_CHANNELS, CONTACT_EVENT_KINDS, CONTACT_ORDERS, CONTACT_ROLES, CONTACT_STATUSES, TIE_KINDS, WARMTH_ORDER,
  logContactEvent, recordContact,
} from '../src/engine/db/contacts'
import {
  MAX_DAILY_SEND_CAP, MAX_NO_REPLY_DAYS, MIN_DAILY_SEND_CAP, MIN_NO_REPLY_DAYS, NETWORK_SEND_MODES, readStoredPermissions,
  writePermissions,
} from '../src/engine/permissions/permissions'
import { permissionsPath } from '../src/engine/common/paths'
import { MODULES, SETTINGS_GROUPS, visibleFields, withField } from '../web/src/lib/forms'
import { SETTINGS_DOC } from '../web/src/lib/docs'
import {
  CONTACT_CHANNEL_LABELS, CONTACT_EVENT_LABELS, CONTACT_ORDER_LABELS, CONTACT_ROLE_LABELS, CONTACT_STATUS_LABELS,
  CONTACT_WARMTH_LABELS, CONTACTS_PATH, DAILY_SEND_CAP_BOUNDS, DEFAULT_CONTACT_ORDER, NO_REPLY_DAYS_BOUNDS, TIE_KIND_LABELS,
  WARMTH_ORDER as WEB_WARMTH_ORDER, contactDegreeLabel, contactIdFromSection, contactSection, contactStatusLabel,
  contactsPathFor, filterContacts, statusCounts,
} from '../web/src/lib/network'
import { readFileSync } from 'node:fs'
import { VIEWS, hashFor, routeFromHash } from '../web/src/lib/routing'
import type { PermissionsView } from '../web/src/lib/types'

let box: Sandbox
let db: Db
let ids: { app: number; ana: number; ben: number; cai: number; dee: number }

const call = (method: string, path: string, body?: unknown, query = '') =>
  handleApi({ db, home: box.home }, { method, path, query: new URLSearchParams(query), body }) as { status: number; body: Json }

const setNetwork = (on: boolean, network?: Record<string, number>) => {
  const { permissions, revision } = readStoredPermissions(permissionsPath(box.home))
  writePermissions({
    ...permissions, modules: { ...permissions.modules, network: on }, network: { ...permissions.network, ...network },
  }, revision, permissionsPath(box.home))
}

beforeEach(() => {
  box = sandbox()
  db = migratedDb(box.home)
  const posting = upsertPosting(db, { source: 'manual', url: 'https://jobs.example.com/1', title: 'Platform Engineer', company: 'Acme' })
  const app = createApplication(db, { postingId: posting.id, status: 'applied' }).id
  updateApplicationFields(db, app, { title_override: 'Staff Platform Engineer' })
  const ana = recordContact(db, {
    name: 'Ana Example', role: 'recruiter', company: 'Acme', application_id: app, channel: 'linkedin',
    profile_url: 'https://www.linkedin.com/in/ana-example', relevance: 'Hires platform engineers',
  }).contact.id
  const ben = recordContact(db, {
    name: 'Ben Example', role: 'hiring_manager', company: 'Acme', application_id: app, channel: 'email',
    email: 'ben@example.com',
  }).contact.id
  const cai = recordContact(db, { name: 'Cai Example', role: 'founder', company: 'Beta Labs', channel: 'x' }).contact.id
  const dee = recordContact(db, {
    name: 'Dee Example', role: 'employee', company: 'Beta Labs', channel: 'linkedin', degree: 2, department: 'Engineering',
    team: 'Platform', profile_url: 'https://www.linkedin.com/in/dee-example',
    ties: [
      { kind: 'alumni_school', evidence: 'Example University, 2015', via: 'Example University' },
      { kind: 'mutual', evidence: '3 mutual connections', via: 'Eve Example' },
    ],
  }).contact.id
  logContactEvent(db, ana, { kind: 'drafted', body: 'Hi Ana, <b>hello</b>' })
  logContactEvent(db, ana, { kind: 'sent', body: 'Hi Ana, <b>hello</b>' })
  logContactEvent(db, ana, { kind: 'reply', body: 'Thanks, <script>x</script> happy to chat' })
  logContactEvent(db, ben, { kind: 'sent', body: 'Hello Ben' })
  ids = { app, ana, ben, cai, dee }
})

afterEach(() => {
  db.close()
  box.cleanup()
})

describe('GET /api/contacts', () => {
  test('lists every contact with last activity, its application and the engine lists, with the network module off', () => {
    expect(readStoredPermissions(permissionsPath(box.home)).permissions.modules.network).toBe(false)
    const { status, body } = call('GET', '/api/contacts')
    expect(status).toBe(200)
    expect(body.statuses).toEqual([...CONTACT_STATUSES])
    expect(body.roles).toEqual([...CONTACT_ROLES])
    expect(body.channels).toEqual([...CONTACT_CHANNELS])
    expect(body.contacts.map((contact: Json) => contact.name).sort()).toEqual(['Ana Example', 'Ben Example', 'Cai Example', 'Dee Example'])
    const ana = body.contacts.find((contact: Json) => contact.id === ids.ana)
    expect(ana).toMatchObject({
      status: 'replied', channel: 'linkedin', role: 'recruiter', application_id: ids.app,
      application_company: 'Acme', application_title: 'Staff Platform Engineer',
    })
    expect(ana.last_event_at).toBe(call('GET', `/api/contacts/${ids.ana}`).body.events.at(-1).occurred_at)
    expect(body.contacts.find((contact: Json) => contact.id === ids.cai)).toMatchObject({
      application_id: null, application_company: null, application_title: null,
    })
  })

  test('filters by status, channel, role, company and application', () => {
    const names = (query: string) => call('GET', '/api/contacts', undefined, query).body.contacts.map((contact: Json) => contact.name).sort()
    expect(names('status=requested')).toEqual(['Ben Example'])
    expect(names('channel=x')).toEqual(['Cai Example'])
    expect(names('role=hiring_manager')).toEqual(['Ben Example'])
    expect(names('company=beta labs')).toEqual(['Cai Example', 'Dee Example'])
    expect(names(`application_id=${ids.app}`)).toEqual(['Ana Example', 'Ben Example'])
    expect(names('status=replied&channel=email')).toEqual([])
  })

  test('order=warmth lists the warmest first, and every contact carries its ties and warmth', () => {
    const { status, body } = call('GET', '/api/contacts', undefined, 'order=warmth')
    expect(status).toBe(200)
    expect(body.orders).toEqual([...CONTACT_ORDERS])
    expect(body.warmths).toEqual([...WARMTH_ORDER])
    expect(body.tie_kinds).toEqual([...TIE_KINDS])
    expect(body.contacts[0]).toMatchObject({
      id: ids.dee, warmth: 'mutual', degree: 2, department: 'Engineering', team: 'Platform',
    })
    expect(body.contacts[0].ties.map((tie: Json) => [tie.kind, tie.via, tie.evidence])).toEqual([
      ['alumni_school', 'Example University', 'Example University, 2015'],
      ['mutual', 'Eve Example', '3 mutual connections'],
    ])
    const ranks = body.contacts.map((contact: Json) => WARMTH_ORDER.indexOf(contact.warmth))
    expect(ranks).toEqual([...ranks].sort((a: number, b: number) => a - b))
    for (const contact of body.contacts.slice(1)) expect(contact).toMatchObject({ warmth: 'cold', ties: [] })
    expect(call('GET', '/api/contacts', undefined, 'order=recent').status).toBe(200)
    expect(call('GET', '/api/contacts', undefined, 'order=coldest').status).toBe(400)
  })

  test('refuses an unknown filter value or key', () => {
    expect(call('GET', '/api/contacts', undefined, 'status=ghosted').status).toBe(400)
    expect(call('GET', '/api/contacts', undefined, 'role=ceo').status).toBe(400)
    expect(call('GET', '/api/contacts', undefined, 'colour=red').status).toBe(400)
  })
})

describe('GET /api/contacts/:id', () => {
  test('returns the contact with its events oldest first, bodies stored as sent', () => {
    const { status, body } = call('GET', `/api/contacts/${ids.ana}`)
    expect(status).toBe(200)
    expect(body).toMatchObject({ name: 'Ana Example', application_company: 'Acme', status: 'replied' })
    expect(body.events.map((event: Json) => event.kind)).toEqual(['found', 'drafted', 'sent', 'reply'])
    expect(body.events.map((event: Json) => event.to_status)).toEqual(['found', 'drafted', 'requested', 'replied'])
    expect(body.events[3]).toMatchObject({ channel: 'linkedin', from_status: 'requested', body: 'Thanks, <script>x</script> happy to chat' })
  })

  test('carries ties, warmth, degree, department and team', () => {
    const { body } = call('GET', `/api/contacts/${ids.dee}`)
    expect(body).toMatchObject({ warmth: 'mutual', degree: 2, department: 'Engineering', team: 'Platform' })
    expect(body.ties.map((tie: Json) => tie.kind)).toEqual(['alumni_school', 'mutual'])
    expect(call('GET', `/api/contacts/${ids.cai}`).body).toMatchObject({ warmth: 'cold', ties: [], degree: null })
  })

  test('404s for a missing contact', () => {
    expect(call('GET', '/api/contacts/9999').status).toBe(404)
  })
})

describe('PUT /api/contacts/:id/status', () => {
  test('moves the status and records it as a status_change event, with the network module off', () => {
    const { status, body } = call('PUT', `/api/contacts/${ids.ben}/status`, { status: 'meeting', note: 'Call booked for Friday' })
    expect(status).toBe(200)
    expect(body.status).toBe('meeting')
    expect(body.events.at(-1)).toMatchObject({
      kind: 'status_change', from_status: 'requested', to_status: 'meeting', body: 'Call booked for Friday',
    })
    expect(call('GET', '/api/contacts', undefined, 'status=meeting').body.contacts.map((contact: Json) => contact.id)).toEqual([ids.ben])
  })

  test('takes no note and refuses an unknown status, extra fields and a missing contact', () => {
    expect(call('PUT', `/api/contacts/${ids.cai}/status`, { status: 'declined' }).body.events.at(-1).body).toBeNull()
    expect(call('PUT', `/api/contacts/${ids.cai}/status`, { status: 'ghosted' }).status).toBe(400)
    expect(call('PUT', `/api/contacts/${ids.cai}/status`, { status: 'found', name: 'X' }).status).toBe(400)
    expect(call('PUT', '/api/contacts/9999/status', { status: 'found' }).status).toBe(404)
  })

  test('works with the network module on', () => {
    setNetwork(true)
    expect(call('PUT', `/api/contacts/${ids.cai}/status`, { status: 'connected' }).body.status).toBe('connected')
  })
})

describe('the HTTP server', () => {
  let dash: Dashboard
  beforeEach(async () => {
    dash = await startDashboard({ home: box.home, port: 0, open: false, out: () => undefined })
  })
  afterEach(async () => {
    await dash.close()
  })

  test('the status change needs the dashboard header and a same-origin Origin', async () => {
    const put = (headers: Record<string, string>) => fetch(`${dash.url}/api/contacts/${ids.cai}/status`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ status: 'declined' }),
    })
    expect((await put({})).status).toBe(403)
    expect((await put({ 'X-JobDuck-Dashboard': '1', Origin: 'http://evil.example.com' })).status).toBe(403)
    const ok = await put({ 'X-JobDuck-Dashboard': '1', Origin: dash.url })
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as Json).status).toBe('declined')
    expect(((await (await fetch(`${dash.url}/api/contacts`)).json()) as Json).contacts.length).toBe(4)
    expect((await fetch(`${dash.url}/api/contacts?order=warmth`, { headers: { Host: 'evil.example.com' } })).status).toBe(403)
  })
})

test("an application's detail carries its contacts", () => {
  const { body } = call('GET', `/api/applications/${ids.app}`)
  expect(body.contacts.map((contact: Json) => contact.name)).toEqual(['Ana Example', 'Ben Example'])
  expect(body.contacts[0]).toMatchObject({ status: 'replied', role: 'recruiter', channel: 'linkedin' })
})

describe('Network page helpers', () => {
  test('every engine status, role, channel and event kind has a Title Case label', () => {
    const titleCase = /^[A-Z][A-Za-z]*( [A-Z][A-Za-z]*)*$/
    for (const [values, labels] of [
      [CONTACT_STATUSES, CONTACT_STATUS_LABELS], [CONTACT_ROLES, CONTACT_ROLE_LABELS],
      [CONTACT_CHANNELS, CONTACT_CHANNEL_LABELS], [CONTACT_EVENT_KINDS, CONTACT_EVENT_LABELS],
    ] as const) {
      expect(Object.keys(labels).sort()).toEqual([...values].sort())
      for (const value of values) expect(labels[value]).toMatch(titleCase)
    }
    expect(CONTACT_STATUSES.map(contactStatusLabel)).toEqual([
      'Found', 'Drafted', 'Requested', 'Connected', 'Replied', 'Referred', 'Meeting', 'No Reply', 'Declined',
    ])
    expect(CONTACT_CHANNELS.map((channel) => CONTACT_CHANNEL_LABELS[channel])).toEqual(['LinkedIn', 'X', 'Email'])
  })

  test('filterContacts matches status, channel, role and a name or company search', () => {
    const contacts = call('GET', '/api/contacts').body.contacts as Json[]
    const names = (filter: Partial<Parameters<typeof filterContacts>[1]>) =>
      filterContacts(contacts, { status: '', channel: '', role: '', search: '', ...filter }).map((contact) => contact.name).sort()
    expect(names({})).toHaveLength(4)
    expect(names({ status: 'replied' })).toEqual(['Ana Example'])
    expect(names({ channel: 'email' })).toEqual(['Ben Example'])
    expect(names({ role: 'founder' })).toEqual(['Cai Example'])
    expect(names({ search: 'beta' })).toEqual(['Cai Example', 'Dee Example'])
    expect(names({ search: '  BEN ' })).toEqual(['Ben Example'])
    expect(names({ search: 'acme', role: 'recruiter' })).toEqual(['Ana Example'])
    expect(statusCounts(contacts, CONTACT_STATUSES)).toMatchObject({ found: 2, requested: 1, replied: 1, meeting: 0 })
  })

  test('warmth, tie kind and sort labels follow the engine, warmth in its order', () => {
    const titleCase = /^[A-Z][A-Za-z]*( [A-Z][A-Za-z]*)*$/
    expect(WEB_WARMTH_ORDER).toEqual([...WARMTH_ORDER])
    expect(Object.keys(TIE_KIND_LABELS).sort()).toEqual([...TIE_KINDS].sort())
    expect(Object.keys(CONTACT_ORDER_LABELS)).toEqual([...CONTACT_ORDERS])
    for (const label of [...Object.values(CONTACT_WARMTH_LABELS), ...Object.values(TIE_KIND_LABELS), ...Object.values(CONTACT_ORDER_LABELS)]) {
      expect(label).toMatch(titleCase)
    }
    expect(CONTACT_ORDER_LABELS[DEFAULT_CONTACT_ORDER]).toBe('Recent Activity')
    expect(contactsPathFor('recent')).toBe(CONTACTS_PATH)
    expect(contactsPathFor('warmth')).toBe(`${CONTACTS_PATH}?order=warmth`)
    expect([1, 2, 3].map(contactDegreeLabel)).toEqual(['1st', '2nd', '3rd'])
    expect(contactDegreeLabel(null)).toBe('')
  })

  test('#network/<id> deep-links to a contact', () => {
    expect(VIEWS).toContain('network')
    expect(DASHBOARD_VIEWS).toContain('network')
    const hash = hashFor({ view: 'network', section: contactSection(ids.ana) })
    expect(hash).toBe(`#network/${ids.ana}`)
    expect(routeFromHash(hash)).toEqual({ view: 'network', section: String(ids.ana) })
    expect(contactIdFromSection(routeFromHash(hash).section)).toBe(ids.ana)
    expect(contactIdFromSection(null)).toBeNull()
    expect(contactIdFromSection('0')).toBeNull()
    expect(contactIdFromSection('abc')).toBeNull()
  })
})

describe('Networking settings', () => {
  const networking = SETTINGS_GROUPS.find((group) => group.title === 'Networking')!

  test('Network is a module switch and its settings use the engine bounds, shown only when it is on', () => {
    expect(MODULES.map(([key]) => key)).toContain('network')
    expect(DAILY_SEND_CAP_BOUNDS).toEqual({ min: MIN_DAILY_SEND_CAP, max: MAX_DAILY_SEND_CAP })
    expect(NO_REPLY_DAYS_BOUNDS).toEqual({ min: MIN_NO_REPLY_DAYS, max: MAX_NO_REPLY_DAYS })
    expect(networking.fields.map((field) => [field.key, field.label, field.min, field.max])).toEqual([
      ['network.send_mode', 'Send Mode', undefined, undefined],
      ['network.daily_send_cap', 'Daily Send Cap', MIN_DAILY_SEND_CAP, MAX_DAILY_SEND_CAP],
      ['network.no_reply_days', 'No Reply After Days', MIN_NO_REPLY_DAYS, MAX_NO_REPLY_DAYS],
    ])
    expect(networking.when?.({ modules: { network: false } })).toBe(false)
    expect(networking.when?.({ modules: { network: true } })).toBe(true)
    expect(visibleFields(networking, { modules: { network: true } })).toHaveLength(3)
  })

  test('Send Mode offers every engine mode with its label, and its help names the limits and LinkedIn\'s terms', () => {
    const sendMode = networking.fields.find((field) => field.key === 'network.send_mode')!
    expect(sendMode.type).toBe('select')
    expect(sendMode.options).toEqual([
      ['approve_each', 'Ask me before every message'],
      ['full_auto', 'Send drafted intros on their own'],
    ])
    expect(sendMode.options!.map(([value]) => value)).toEqual([...NETWORK_SEND_MODES])
    expect(sendMode.help).toMatch(/daily send cap/i)
    expect(sendMode.help).toMatch(/pause between sends/i)
    expect(sendMode.help).toMatch(/one intro per person/i)
    expect(sendMode.help).toMatch(/LinkedIn's terms forbid automated messaging/)
  })

  test('saving full_auto writes send_mode, and saving approve_each removes the key from permissions.toml', () => {
    setNetwork(true)
    const sendMode = networking.fields.find((field) => field.key === 'network.send_mode')!
    const save = (value: string) => {
      const view = call('GET', '/api/permissions').body as PermissionsView
      const draft = withField(SETTINGS_DOC.fromView(view), sendMode, value)
      expect(call('PUT', '/api/permissions', SETTINGS_DOC.body(draft, SETTINGS_DOC.fromView(view), view)).status).toBe(200)
      return readFileSync(permissionsPath(box.home), 'utf8')
    }
    expect(save('full_auto')).toMatch(/^send_mode = "full_auto"(\s|$)/m)
    expect(readStoredPermissions(permissionsPath(box.home)).permissions.network.send_mode).toBe('full_auto')
    expect(save('approve_each')).not.toMatch(/send_mode/)
    expect(readStoredPermissions(permissionsPath(box.home)).permissions.network.send_mode).toBe('approve_each')
  })

  test('saving settings from the dashboard keeps network = true and the [network] values', () => {
    setNetwork(true, { daily_send_cap: 7, no_reply_days: 21 })
    const view = call('GET', '/api/permissions').body as PermissionsView
    const cvField = SETTINGS_GROUPS.flatMap((group) => group.fields).find((field) => field.key === 'cv.page_limit')!
    const draft = withField(SETTINGS_DOC.fromView(view), cvField, 1)
    const saved = call('PUT', '/api/permissions', SETTINGS_DOC.body(draft, SETTINGS_DOC.fromView(view), view))
    expect(saved.status).toBe(200)
    const stored = readStoredPermissions(permissionsPath(box.home)).permissions
    expect(stored.modules.network).toBe(true)
    expect(stored.network).toEqual({ daily_send_cap: 7, no_reply_days: 21, send_mode: 'approve_each' })
    expect(stored.cv.page_limit).toBe(1)
  })

  test('the dashboard saves edited [network] values and the engine refuses one out of bounds', () => {
    setNetwork(true)
    const view = call('GET', '/api/permissions').body as PermissionsView
    const field = (key: string) => networking.fields.find((candidate) => candidate.key === key)!
    const draft = withField(withField(SETTINGS_DOC.fromView(view), field('network.daily_send_cap'), 25), field('network.no_reply_days'), 30)
    expect(call('PUT', '/api/permissions', SETTINGS_DOC.body(draft, draft, view)).status).toBe(200)
    expect(readStoredPermissions(permissionsPath(box.home)).permissions.network).toEqual({ daily_send_cap: 25, no_reply_days: 30, send_mode: 'approve_each' })
    const current = call('GET', '/api/permissions').body as PermissionsView
    const tooMany = withField(SETTINGS_DOC.fromView(current), field('network.daily_send_cap'), MAX_DAILY_SEND_CAP + 1)
    expect(call('PUT', '/api/permissions', SETTINGS_DOC.body(tooMany, tooMany, current)).status).toBe(400)
  })
})
