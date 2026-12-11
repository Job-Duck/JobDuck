import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { type Sandbox, sandbox } from './helpers'
import { dbPath } from '../src/engine/common/paths'
import { createApplication } from '../src/engine/db/applications'
import { NETWORK_NOTICE_TEXT } from '../src/engine/db/contacts'
import { openDb } from '../src/engine/db/client'
import { upsertPosting } from '../src/engine/db/postings'
import { createServer, type JobduckServer } from '../src/mcp/server'
import { NETWORK_DISABLED } from '../src/mcp/tools'

let box: Sandbox
let jobduck: JobduckServer
let client: Client
let seq = 0

beforeEach(async () => {
  box = sandbox()
  const refuse = async (input: string): Promise<never> => {
    throw new Error(`unexpected network call ${input}`)
  }
  jobduck = createServer({ home: box.home, fetch: refuse, lookup: refuse, sleep: async () => {} })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  client = new Client({ name: 'jobduck-test', version: '0.0.0' })
  await Promise.all([jobduck.server.connect(serverTransport), client.connect(clientTransport)])
})

afterEach(async () => {
  await client.close()
  await jobduck.close()
  box.cleanup()
})

interface ToolResult { isError?: boolean; content: { type: string; text: string }[] }

interface ContactView {
  id: number
  status: string
  channel: string | null
  application_id: number | null
}

interface EventView {
  kind: string
  channel: string | null
  body: string | null
  from_status: string | null
  to_status: string | null
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  return (await client.callTool({ name, arguments: args })) as ToolResult
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function data<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = await call(name, args)
  if (result.isError) throw new Error(`${name} failed: ${result.content[0]?.text}`)
  return JSON.parse(result.content[0]!.text) as T
}

async function refusal(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const result = await call(name, args)
  expect(result.isError).toBe(true)
  return result.content[0]!.text
}

const permissionsFile = () => join(box.home, 'permissions.toml')

const editPermissions = (from: string, to: string) => {
  const text = readFileSync(permissionsFile(), 'utf8')
  expect(text).toContain(from)
  writeFileSync(permissionsFile(), text.replace(from, to))
}

const MAIL_ACCOUNT = 'you@example.com'
const LINKEDIN_ACCOUNT = 'https://www.linkedin.com/in/your-name'
const X_ACCOUNT = '@your_handle'

const setNetworkAccounts = (accounts: Record<string, string>) => {
  const lines = Object.entries(accounts).map(([key, value]) => `${key} = "${value}"\n`).join('')
  editPermissions('[network]\n', `[network]\n${lines}`)
}

const enableNetwork = (accounts: Record<string, string> = {
  mail_account: MAIL_ACCOUNT, linkedin_account: LINKEDIN_ACCOUNT, x_account: X_ACCOUNT,
}) => {
  editPermissions('[modules]\n', '[modules]\nnetwork = true\n')
  setNetworkAccounts(accounts)
}

const application = () => {
  seq += 1
  const db = openDb(dbPath(box.home))
  try {
    const posting = upsertPosting(db, {
      source: 'manual', url: `https://jobs.example.com/${seq}`, title: 'Engineer', company: 'Acme',
    })
    return createApplication(db, { postingId: posting.id, status: 'applied' })
  } finally {
    db.close()
  }
}

const person = async (overrides: Record<string, unknown> = {}) => {
  seq += 1
  return (await data<{ contact: ContactView; created: boolean }>('record_contact', {
    name: 'Alex Example', company: 'Acme', role: 'recruiter', channel: 'linkedin',
    profile_url: `https://www.linkedin.com/in/example-${seq}`, relevance: 'Hires platform engineers', ...overrides,
  })).contact
}

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

test('with the network module off the writing tools refuse and the reading tools still work', async () => {
  const writes: [string, Record<string, unknown>][] = [
    ['record_contact', { name: 'Alex Example', company: 'Acme' }],
    ['update_contact', { id: 1, title: 'Recruiter' }],
    ['set_contact_status', { id: 1, status: 'meeting' }],
    ['log_contact_event', { id: 1, kind: 'note', body: 'Met at a meetup' }],
    ['mark_network_notice_shown', {}],
  ]
  for (const [name, args] of writes) expect(await refusal(name, args)).toBe(NETWORK_DISABLED)

  expect((await data<{ contacts: unknown[] }>('list_contacts')).contacts).toEqual([])
  expect(await refusal('get_contact', { id: 1 })).toBe('contact 1 not found')
  const status = await data<{ daily_send_cap: number; terms_notice_due: boolean }>('get_network_status')
  expect(status.daily_send_cap).toBeGreaterThan(0)
  expect(status.terms_notice_due).toBe(true)
})

test('contacts recorded while the module was on stay readable after it is turned off', async () => {
  enableNetwork()
  const contact = await person()
  editPermissions('network = true', 'network = false')

  expect((await data<{ contacts: ContactView[] }>('list_contacts')).contacts.map((c) => c.id)).toEqual([contact.id])
  expect((await data<{ contact: ContactView }>('get_contact', { id: contact.id })).contact.id).toBe(contact.id)
  expect(await refusal('record_contact', { name: 'Sam Example', company: 'Acme' })).toBe(NETWORK_DISABLED)
})

test('an agent records a contact for an application, logs an intro and a reply, and reads the whole timeline', async () => {
  enableNetwork()
  const app = application()
  const recorded = await data<{ contact: ContactView; created: boolean }>('record_contact', {
    name: 'Alex Example', company: 'Acme', role: 'hiring_manager', title: 'Engineering Manager',
    application_id: app.id, profile_url: 'https://www.linkedin.com/in/alex-example', channel: 'linkedin',
    relevance: 'Leads the team the posting hires for',
  })
  expect(recorded.created).toBe(true)
  expect(recorded.contact).toMatchObject({ status: 'found', application_id: app.id, channel: 'linkedin' })
  const id = recorded.contact.id

  const again = await data<{ contact: ContactView; created: boolean }>('record_contact', {
    name: 'Alex E.', company: 'Acme', profile_url: 'https://www.linkedin.com/in/alex-example',
  })
  expect(again).toMatchObject({ created: false, contact: { id } })

  expect((await data('log_contact_event', { id, kind: 'drafted', body: 'Hi Alex, ...' })).contact.status).toBe('drafted')
  const sent = await data('log_contact_event', { id, kind: 'sent', account: MAIL_ACCOUNT, channel: 'email', body: 'Hi Alex, ...' })
  expect(sent.contact.status).toBe('requested')
  expect(sent.event).toMatchObject({ kind: 'sent', channel: 'email' })
  const reply = await data('log_contact_event', { id, kind: 'reply', body: 'Happy to refer you.' })
  expect(reply.contact.status).toBe('replied')
  expect(reply.event.channel).toBe('linkedin')

  const updated = await data('update_contact', { id, title: null, email: 'alex@example.com' })
  expect(updated.contact).toMatchObject({ title: null, email: 'alex@example.com', status: 'replied' })

  const referred = await data('set_contact_status', { id, status: 'referred', note: 'Offered a referral' })
  expect(referred.contact.status).toBe('referred')
  expect(referred.event).toMatchObject({ kind: 'status_change', from_status: 'replied', to_status: 'referred' })

  const { contact } = await data<{ contact: ContactView & { events: EventView[] } }>('get_contact', { id })
  expect(contact.status).toBe('referred')
  expect(contact.events.map((event) => [event.kind, event.channel, event.to_status])).toEqual([
    ['found', 'linkedin', 'found'],
    ['drafted', 'linkedin', 'drafted'],
    ['sent', 'email', 'requested'],
    ['reply', 'linkedin', 'replied'],
    ['status_change', null, 'referred'],
  ])
  expect(contact.events[3]!.body).toBe('Happy to refer you.')

  const listed = await data<{ contacts: ContactView[] }>('list_contacts', { application_id: app.id })
  expect(listed.contacts.map((row) => row.id)).toEqual([id])
  expect((await data('list_contacts', { status: 'found' })).contacts).toEqual([])
})

test('record_contact and update_contact store ties, and get_contact and list_contacts return ties and warmth', async () => {
  enableNetwork()
  const cold = await person({ role: 'hiring_manager' })
  const recorded = await data('record_contact', {
    name: 'Pat Example', company: 'Acme', role: 'referrer', degree: 2, department: 'Engineering', team: 'Payments',
    profile_url: 'https://www.linkedin.com/in/pat-example',
    ties: [{ kind: 'alumni_school', evidence: 'Example University, Class of 2015', via: 'Example University' }],
  })
  expect(recorded.contact).toMatchObject({
    role: 'referrer', degree: 2, department: 'Engineering', team: 'Payments', warmth: 'alumni',
    ties: [{ kind: 'alumni_school', via: 'Example University', evidence: 'Example University, Class of 2015' }],
  })
  const id = recorded.contact.id

  const kept = await data('update_contact', { id, title: 'Engineer' })
  expect(kept.contact.ties).toHaveLength(1)
  const replaced = await data('update_contact', { id, ties: [{ kind: 'known', evidence: '1st-degree connection' }] })
  expect(replaced.contact).toMatchObject({ warmth: 'known', ties: [{ kind: 'known', via: null }] })

  expect((await data('get_contact', { id })).contact).toMatchObject({ warmth: 'known', ties: [{ kind: 'known' }] })
  expect((await data('get_contact', { id: cold.id })).contact).toMatchObject({ warmth: 'cold', ties: [] })
  const warmest = await data<{ contacts: { id: number; warmth: string }[] }>('list_contacts', { order: 'warmth' })
  expect(warmest.contacts.map((row) => [row.id, row.warmth])).toEqual([[id, 'known'], [cold.id, 'cold']])

  expect(await refusal('record_contact', { name: 'A', company: 'Acme', ties: [{ kind: 'mutual', evidence: '' }] })).toBeTruthy()
  expect(await refusal('update_contact', { id, ties: [{ kind: 'neighbour', evidence: 'Lives nearby' }] })).toBeTruthy()
  expect(await refusal('update_contact', { id, ties: [{ kind: 'mutual', evidence: ' ' }] })).toContain('a tie needs its evidence')
  expect(await refusal('list_contacts', { order: 'oldest' })).toBeTruthy()
  expect((await data('get_contact', { id })).contact.ties).toHaveLength(1)
})

test('the contact tools tell the agent to record only ties the page shows, with their evidence', async () => {
  const { tools } = await client.listTools()
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  for (const name of ['record_contact', 'update_contact']) {
    const tool = byName.get(name)!
    expect(tool.description).toContain('Record only a tie the page shows')
    expect(tool.description).toContain('with its evidence')
    const properties = tool.inputSchema.properties as Record<string, { description?: string }>
    expect(Object.keys(properties)).toEqual(expect.arrayContaining(['degree', 'department', 'team', 'ties']))
    expect(properties.ties!.description).toContain('never claim a tie the page does not show')
    expect(JSON.stringify(properties.role)).toContain('referrer')
  }
  expect(byName.get('update_contact')!.description).toContain('replaces all of the contact\'s ties')
  expect(Object.keys(byName.get('list_contacts')!.inputSchema.properties!)).toContain('order')
  expect(byName.get('list_contacts')!.description).toContain('warmth')
  expect(byName.get('get_contact')!.description).toContain('ties')
})

test('set_contact_status sets meeting, declined and no_reply', async () => {
  enableNetwork()
  for (const status of ['meeting', 'declined', 'no_reply']) {
    const contact = await person()
    expect((await data('set_contact_status', { id: contact.id, status })).contact.status).toBe(status)
  }
})

test('networking tools surface data-layer errors as isError results', async () => {
  enableNetwork()
  expect(await refusal('get_contact', { id: 999 })).toBe('contact 999 not found')
  expect(await refusal('record_contact', { name: 'Alex Example', company: 'Acme', application_id: 999 }))
    .toBe('application 999 not found')
  expect(await refusal('log_contact_event', { id: 999, kind: 'note' })).toBe('contact 999 not found')
  expect(await refusal('set_contact_status', { id: 1, status: 'friends' })).toContain('status')
  expect(await refusal('record_contact', { name: 'Alex Example', company: 'Acme', email: 'not-an-email' }))
    .toContain('email is invalid')
})

test('log_contact_event refuses a sent past the daily cap, and get_network_status counts what is left', async () => {
  enableNetwork()
  editPermissions('daily_send_cap = 10', 'daily_send_cap = 2')
  const status = await data('get_network_status')
  expect(status).toMatchObject({ daily_send_cap: 2, sent_today: 0, remaining_today: 2, no_reply_days: 14 })

  for (let n = 0; n < 2; n += 1) {
    const contact = await person()
    await data('log_contact_event', { id: contact.id, kind: 'sent', account: LINKEDIN_ACCOUNT, body: 'Hi' })
  }
  expect(await data('get_network_status')).toMatchObject({ sent_today: 2, remaining_today: 0 })

  const third = await person()
  expect(await refusal('log_contact_event', { id: third.id, kind: 'sent', account: LINKEDIN_ACCOUNT, body: 'Hi' })).toContain('daily send cap reached')
  expect((await data('get_contact', { id: third.id })).contact.status).toBe('found')
  expect((await data('get_network_status')).sent_today).toBe(2)

  await data('log_contact_event', { id: third.id, kind: 'drafted', body: 'Hi' })
  await data('log_contact_event', { id: third.id, kind: 'note', body: 'Send tomorrow' })
})

test('get_network_status lists requested contacts with no reply after no_reply_days', async () => {
  enableNetwork()
  editPermissions('no_reply_days = 14', 'no_reply_days = 7')
  const silent = await person()
  await data('log_contact_event', { id: silent.id, kind: 'sent', account: LINKEDIN_ACCOUNT, occurred_at: daysAgo(8) })
  const answered = await person()
  await data('log_contact_event', { id: answered.id, kind: 'sent', account: LINKEDIN_ACCOUNT, occurred_at: daysAgo(9) })
  await data('log_contact_event', { id: answered.id, kind: 'reply', body: 'Thanks', occurred_at: daysAgo(2) })
  const recent = await person()
  await data('log_contact_event', { id: recent.id, kind: 'sent', account: LINKEDIN_ACCOUNT, occurred_at: daysAgo(3) })

  const status = await data<{ no_reply_days: number; no_reply_due: ContactView[]; sent_today: number }>('get_network_status')
  expect(status.no_reply_days).toBe(7)
  expect(status.sent_today).toBe(0)
  expect(status.no_reply_due.map((contact) => contact.id)).toEqual([silent.id])

  await data('set_contact_status', { id: silent.id, status: 'no_reply' })
  expect((await data('get_network_status')).no_reply_due).toEqual([])
})

test('terms_notice_due is true until mark_network_notice_shown is called, then false', async () => {
  enableNetwork()
  expect((await data('get_network_status')).terms_notice_due).toBe(true)
  const first = await data<{ shown_at: string; terms_notice_due: boolean }>('mark_network_notice_shown')
  expect(first.terms_notice_due).toBe(false)
  expect((await data('get_network_status')).terms_notice_due).toBe(false)
  expect((await data('mark_network_notice_shown')).shown_at).toBe(first.shown_at)
})

const setSendMode = (mode: 'approve_each' | 'full_auto') => {
  const text = readFileSync(permissionsFile(), 'utf8').replace(/^send_mode = .*\n/m, '')
  writeFileSync(permissionsFile(), text.replace('[network]\n', `[network]\nsend_mode = "${mode}"\n`))
}

interface NoticeStatus { send_mode: string; terms_notice_due: boolean; terms_notice_kind: string | null }

test('get_network_status reports send_mode and owes the full-auto notice once full auto is turned on', async () => {
  enableNetwork()
  expect(await data<NoticeStatus>('get_network_status'))
    .toMatchObject({ send_mode: 'approve_each', terms_notice_due: true, terms_notice_kind: 'first' })
  expect(await data('mark_network_notice_shown')).toMatchObject({ kind: 'first', terms_notice_due: false })
  expect(await data<NoticeStatus>('get_network_status'))
    .toMatchObject({ send_mode: 'approve_each', terms_notice_due: false, terms_notice_kind: null })

  setSendMode('full_auto')
  expect(await data<NoticeStatus>('get_network_status'))
    .toMatchObject({ send_mode: 'full_auto', terms_notice_due: true, terms_notice_kind: 'full_auto' })
  expect(await data('mark_network_notice_shown')).toMatchObject({ kind: 'full_auto', terms_notice_due: false })
  expect(await data<NoticeStatus>('get_network_status'))
    .toMatchObject({ send_mode: 'full_auto', terms_notice_due: false, terms_notice_kind: null })

  setSendMode('approve_each')
  expect((await data<NoticeStatus>('get_network_status')).terms_notice_due).toBe(false)
  setSendMode('full_auto')
  expect((await data<NoticeStatus>('get_network_status')).terms_notice_due).toBe(false)
})

test('in full auto from the start, one mark_network_notice_shown records both notices', async () => {
  enableNetwork()
  setSendMode('full_auto')
  expect(await data<NoticeStatus>('get_network_status')).toMatchObject({ terms_notice_due: true, terms_notice_kind: 'full_auto' })
  await data('mark_network_notice_shown')
  setSendMode('approve_each')
  expect(await data<NoticeStatus>('get_network_status'))
    .toMatchObject({ send_mode: 'approve_each', terms_notice_due: false, terms_notice_kind: null })
})

interface NoticeText { terms_notice_kind: string | null; terms_notice_text: string | null }

test('get_network_status gives the exact notice text for the kind due, and null once it was shown', async () => {
  enableNetwork()
  const first = await data<NoticeText>('get_network_status')
  expect(first).toEqual(expect.objectContaining({ terms_notice_kind: 'first', terms_notice_text: NETWORK_NOTICE_TEXT.first }))
  expect(first.terms_notice_text).toContain('LinkedIn\'s User Agreement forbids automated tools that send messages')
  expect(first.terms_notice_text).toContain('restricted')
  expect(first.terms_notice_text).not.toContain('without asking')

  await data('mark_network_notice_shown')
  expect((await data<NoticeText>('get_network_status')).terms_notice_text).toBeNull()

  setSendMode('full_auto')
  const fullAuto = await data<NoticeText>('get_network_status')
  expect(fullAuto).toEqual(expect.objectContaining({ terms_notice_kind: 'full_auto', terms_notice_text: NETWORK_NOTICE_TEXT.full_auto }))
  expect(fullAuto.terms_notice_text!.startsWith(NETWORK_NOTICE_TEXT.first)).toBe(true)
  expect(fullAuto.terms_notice_text).toContain('now sends each drafted intro without asking, within the daily cap')
  expect(fullAuto.terms_notice_text).toContain('switch back')
  expect(fullAuto.terms_notice_text).toContain('Settings')

  await data('mark_network_notice_shown')
  expect((await data<NoticeText>('get_network_status')).terms_notice_text).toBeNull()
})

test('the notice tools say to mark the notice shown, then begin that turn\'s final answer with terms_notice_text', async () => {
  const { tools } = await client.listTools()
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  expect(byName.get('get_network_status')!.description)
    .toContain('first call mark_network_notice_shown, then begin this turn\'s final answer with terms_notice_text, word for word')
  const mark = byName.get('mark_network_notice_shown')!.description
  expect(mark).toContain('Call it before you answer, then begin this turn\'s final answer with terms_notice_text word for word')
  expect(mark).toContain('Never call it in a turn whose final answer will not carry the notice')
  expect(mark).not.toContain('only after the answer')
})

for (const mode of ['approve_each', 'full_auto'] as const) {
  test(`in ${mode}, log_contact_event refuses a second sent for the same contact and the daily cap still applies`, async () => {
    enableNetwork()
    setSendMode(mode)
    editPermissions('daily_send_cap = 10', 'daily_send_cap = 2')
    const first = await person()
    await data('log_contact_event', { id: first.id, kind: 'sent', account: LINKEDIN_ACCOUNT, body: 'Hi' })
    expect(await refusal('log_contact_event', { id: first.id, kind: 'sent', account: LINKEDIN_ACCOUNT, body: 'Hi again' })).toContain('one intro per person')
    const events = (await data<{ contact: { events: EventView[] } }>('get_contact', { id: first.id })).contact.events
    expect(events.filter((event) => event.kind === 'sent')).toHaveLength(1)
    await data('log_contact_event', { id: first.id, kind: 'note', body: 'Waiting for a reply' })

    const second = await person()
    await data('log_contact_event', { id: second.id, kind: 'sent', account: LINKEDIN_ACCOUNT, body: 'Hi' })
    const third = await person()
    expect(await refusal('log_contact_event', { id: third.id, kind: 'sent', account: LINKEDIN_ACCOUNT, body: 'Hi' })).toContain('daily send cap reached')
    expect(await data('get_network_status')).toMatchObject({ send_mode: mode, sent_today: 2, remaining_today: 0 })
  })
}

test('record_contact, set_contact_status and log_contact_event accept source user, and get_contact returns each source', async () => {
  enableNetwork()
  const contact = await person({ source: 'user' })
  await data('set_contact_status', { id: contact.id, status: 'connected', note: 'They accepted my request', source: 'user' })
  await data('log_contact_event', { id: contact.id, kind: 'note', body: 'Coffee next week' })
  const { contact: read } = await data<{ contact: { events: (EventView & { source: string })[] } }>('get_contact', { id: contact.id })
  expect(read.events.map((event) => [event.kind, event.source]))
    .toEqual([['found', 'user'], ['status_change', 'user'], ['note', 'agent']])
  for (const source of ['dashboard', 'sync', 'robot']) {
    expect((await call('log_contact_event', { id: contact.id, kind: 'note', source })).isError).toBe(true)
  }
})

test('with the cap reached, a user sent is still logged, counts toward nothing, and blocks a later agent intro', async () => {
  enableNetwork()
  editPermissions('daily_send_cap = 10', 'daily_send_cap = 1')
  const first = await person()
  await data('log_contact_event', { id: first.id, kind: 'sent', account: LINKEDIN_ACCOUNT, body: 'Hi' })
  const mine = await person()
  const logged = await data('log_contact_event', { id: mine.id, kind: 'sent', body: 'I wrote to them', source: 'user' })
  expect(logged.event).toMatchObject({ kind: 'sent', source: 'user' })
  expect(await data('get_network_status')).toMatchObject({ sent_today: 1, remaining_today: 0 })
  editPermissions('daily_send_cap = 1', 'daily_send_cap = 10')
  expect(await refusal('log_contact_event', { id: mine.id, kind: 'sent', account: LINKEDIN_ACCOUNT, body: 'Hi' })).toContain('one intro per person')
  expect((await data('log_contact_event', { id: first.id, kind: 'sent', body: 'Following up', source: 'user' })).event.source)
    .toBe('user')
})

test('the contact tools say a user sent is the user\'s own message and faking it is forbidden', async () => {
  const { tools } = await client.listTools()
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  for (const name of ['record_contact', 'set_contact_status', 'log_contact_event']) {
    expect(JSON.stringify(byName.get(name)!.inputSchema)).toContain('forbidden')
  }
  expect(byName.get('log_contact_event')!.description).toContain('never counts toward the')
  expect(byName.get('get_contact')!.description).toContain('source')
  expect(byName.get('get_network_status')!.description).toContain('messages you sent')
})

const eventCount = () => {
  const db = openDb(dbPath(box.home))
  try {
    return (db.prepare('SELECT COUNT(*) AS n FROM contact_events').get() as { n: number }).n
  } finally {
    db.close()
  }
}

test('check_account answers match, mismatch or not_set per page and channel, whatever modules are on', async () => {
  const before = await data('check_account', { page: 'network', channel: 'linkedin', observed: LINKEDIN_ACCOUNT })
  expect(before).toEqual({ status: 'not_set', expected: null, setting: '[network] linkedin_account' })
  setNetworkAccounts({ linkedin_account: 'https://uk.linkedin.com/in/Your-Name/', x_account: 'https://x.com/Your_Handle' })
  expect(await data('check_account', { page: 'network', channel: 'linkedin', observed: 'linkedin.com/in/your-name?trk=nav' }))
    .toEqual({ status: 'match', expected: '/in/your-name', setting: '[network] linkedin_account' })
  expect(await data('check_account', { page: 'network', channel: 'x', observed: '@YOUR_HANDLE' }))
    .toEqual({ status: 'match', expected: '@your_handle', setting: '[network] x_account' })
  expect((await data('check_account', { page: 'network', channel: 'x', observed: '@someone_else' })).status).toBe('mismatch')
  expect((await data('check_account', { page: 'network', channel: 'mail', observed: MAIL_ACCOUNT })).status).toBe('not_set')
  expect((await data('check_account', { page: 'applications', channel: 'mail', observed: MAIL_ACCOUNT })).status).toBe('not_set')
  expect(await refusal('check_account', { page: 'applications', channel: 'x', observed: X_ACCOUNT }))
    .toBe('the applications page has no x account; its channels are mail')
  const { tools } = await client.listTools()
  expect(tools.find((tool) => tool.name === 'check_account')!.annotations?.readOnlyHint).toBe(true)
})

test('get_network_status reports which network channels have an account set', async () => {
  enableNetwork({ linkedin_account: LINKEDIN_ACCOUNT })
  expect((await data('get_network_status')).accounts).toEqual({
    mail: { setting: '[network] mail_account', set: false },
    linkedin: { setting: '[network] linkedin_account', set: true },
    x: { setting: '[network] x_account', set: false },
  })
})

test('an agent sent is refused and records nothing when the account is missing, not set or another one', async () => {
  enableNetwork({ linkedin_account: LINKEDIN_ACCOUNT })
  const contact = await person()
  expect(await refusal('log_contact_event', { id: contact.id, kind: 'sent', body: 'Hi' }))
    .toBe('the linkedin account does not match [network] linkedin_account: expected /in/your-name, observed no account; nothing was recorded')
  expect(await refusal('log_contact_event', { id: contact.id, kind: 'sent', body: 'Hi', account: 'https://www.linkedin.com/in/someone-else' }))
    .toContain('expected /in/your-name, observed "https://www.linkedin.com/in/someone-else"')
  expect(await refusal('log_contact_event', { id: contact.id, kind: 'sent', channel: 'email', body: 'Hi', account: MAIL_ACCOUNT }))
    .toBe('no mail account is set for the network page ([network] mail_account): the user sets it in the dashboard Settings, Networking tab; nothing was recorded')
  expect(await refusal('log_contact_event', { id: contact.id, kind: 'sent', channel: 'x', body: 'Hi', account: X_ACCOUNT }))
    .toContain('[network] x_account')
  expect(eventCount()).toBe(1)
  expect((await data('get_contact', { id: contact.id })).contact.status).toBe('found')
})

test('a matching agent sent stores the normalized account on the event, and get_contact returns it', async () => {
  enableNetwork()
  const contact = await person()
  const sent = await data('log_contact_event', {
    id: contact.id, kind: 'sent', body: 'Hi', account: 'https://uk.linkedin.com/in/Your-Name/?trk=nav',
  })
  expect(sent.event).toMatchObject({ kind: 'sent', channel: 'linkedin', source: 'agent', account: '/in/your-name' })
  const other = await person({ channel: 'email', email: 'alex@example.com', profile_url: null })
  const mailed = await data('log_contact_event', { id: other.id, kind: 'sent', body: 'Hi', account: 'You@Example.com' })
  expect(mailed.event).toMatchObject({ channel: 'email', account: 'you@example.com' })
  const timeline = (await data('get_contact', { id: contact.id })).contact.events
  expect(timeline.map((event: { kind: string; account: string | null }) => [event.kind, event.account]))
    .toEqual([['found', null], ['sent', '/in/your-name']])
})

test('a user sent takes an optional account that is not checked, and other kinds need none', async () => {
  enableNetwork({})
  const contact = await person()
  expect((await data('log_contact_event', { id: contact.id, kind: 'sent', body: 'I wrote', source: 'user' })).event.account).toBeNull()
  const named = await data('log_contact_event', {
    id: contact.id, kind: 'sent', body: 'Again', source: 'user', account: 'https://www.linkedin.com/in/Someone-Else',
  })
  expect(named.event.account).toBe('/in/someone-else')
  expect((await data('log_contact_event', { id: contact.id, kind: 'note', body: 'Coffee' })).event.account).toBeNull()
})
