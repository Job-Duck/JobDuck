import { afterEach, beforeEach, expect, test } from 'bun:test'
import { type Json, type Sandbox, migratedDb, sandbox } from './helpers'
import type { Db } from '../src/engine/db/client'
import {
  type DraftInput, DraftNotFound, DraftSetClosed, MAX_DRAFTS_PER_SET, commitDraftSet, deleteDraft, discardDraftSet, getDraftSet,
  listDraftSets, openDraftSet, reorderDrafts, runSourceFromEnv, saveDrafts, updateDraft,
} from '../src/engine/db/fact-drafts'
import { listFacts, saveFacts } from '../src/engine/db/profile-facts'
import { handleApi } from '../src/dashboard/api'
import { startDashboard } from '../src/dashboard/server'

let box: Sandbox
let db: Db
beforeEach(() => {
  box = sandbox()
  db = migratedDb(box.home)
})
afterEach(() => {
  db.close()
  box.cleanup()
})

const role = { company: 'Acme', title: 'Data Engineer' }
const draft = (action: string, overrides: Partial<DraftInput> = {}): DraftInput => ({
  project: 'Pipeline Migration', category: 'action', action, basis: 'stated', ...overrides,
})
const inferred = draft('Ran migrated jobs alongside cron before cutting over.', {
  category: 'methodology', basis: 'inferred', confidence: 'medium', rationale: 'Parallel runs are the usual way to retire cron jobs.',
})

const openWith = (drafts: DraftInput[]) => {
  const set = openDraftSet(db, { role, target: 'expand:3', note: 'focus on reliability', source: 'agent' })
  return saveDrafts(db, set.id, drafts)
}

const api = (method: string, path: string, body?: unknown, query = '') =>
  handleApi({ db, home: box.home, workspace: box.workspace }, { method, path, query: new URLSearchParams(query), body }) as
    { status: number; body: Json }

test('a draft set opens for one role with its target, note and source, and holds drafts in the given order', () => {
  const set = openWith([draft('Migrated 14 nightly jobs.'), inferred])
  expect(set).toMatchObject({
    company: 'Acme', title: 'Data Engineer', experience_index: null, target: 'expand:3', note: 'focus on reliability',
    status: 'open', source: 'agent', closed_at: null,
  })
  expect(set.drafts.map((item) => [item.action, item.sort_order, item.selected])).toEqual([
    ['Migrated 14 nightly jobs.', 0, true], [inferred.action, 1, true],
  ])
  expect(set.drafts[1]).toMatchObject({ basis: 'inferred', confidence: 'medium', skills: [], tools: [] })
  expect(openDraftSet(db, { role: { ...role, experience_index: 2 }, source: 'dashboard' })).toMatchObject({ target: 'fill_gaps', experience_index: 2 })
})

test('saveDrafts appends after the set’s drafts or replaces them all, and refuses an invalid draft without writing', () => {
  const set = openWith([draft('First.'), draft('Second.')])
  expect(saveDrafts(db, set.id, [draft('Third.', { selected: false })]).drafts.map((item) => [item.action, item.sort_order, item.selected]))
    .toEqual([['First.', 0, true], ['Second.', 1, true], ['Third.', 2, false]])
  expect(saveDrafts(db, set.id, [draft('Only.')], { mode: 'replace' }).drafts.map((item) => [item.action, item.sort_order]))
    .toEqual([['Only.', 0]])
  expect(() => saveDrafts(db, set.id, [draft('Ok.'), { ...inferred, rationale: null }])).toThrow('drafts[1]')
  expect(() => saveDrafts(db, set.id, [draft('Bad.', { tools: ['Air Flow'] })])).toThrow('snake_case')
  expect(getDraftSet(db, set.id)!.drafts.map((item) => item.action)).toEqual(['Only.'])
  const many = Array.from({ length: MAX_DRAFTS_PER_SET }, (_, index) => draft(`Fact ${index}.`))
  expect(() => saveDrafts(db, set.id, many)).toThrow(`at most ${MAX_DRAFTS_PER_SET} drafts`)
})

test('openDraftSet refuses a blank role and a target that is neither fill_gaps nor expand:N', () => {
  expect(() => openDraftSet(db, { role: { company: ' ', title: 'X' }, source: 'agent' })).toThrow('company')
  for (const target of ['expand:0', 'expand:abc', 'more', `expand:${MAX_DRAFTS_PER_SET + 1}`]) {
    expect(() => openDraftSet(db, { role, target, source: 'agent' })).toThrow('target must be')
  }
  expect(listDraftSets(db)).toEqual([])
})

test('updateDraft edits wording and the tick, reorderDrafts takes the full order, deleteDraft removes one', () => {
  const set = openWith([draft('A.'), draft('B.'), draft('C.')])
  const [a, b, c] = set.drafts
  expect(updateDraft(db, b!.id, { action: 'B, reworded.', selected: false })).toMatchObject({ action: 'B, reworded.', selected: false })
  expect(updateDraft(db, b!.id, { outcome: 'Fewer failures.' })).toMatchObject({ action: 'B, reworded.', selected: false, outcome: 'Fewer failures.' })
  expect(() => updateDraft(db, a!.id, { basis: 'inferred' })).toThrow('confidence')
  expect(reorderDrafts(db, set.id, [c!.id, a!.id, b!.id]).drafts.map((item) => item.action)).toEqual(['C.', 'A.', 'B, reworded.'])
  expect(() => reorderDrafts(db, set.id, [c!.id, a!.id])).toThrow('exactly once')
  expect(() => reorderDrafts(db, set.id, [c!.id, a!.id, a!.id])).toThrow('exactly once')
  expect(deleteDraft(db, a!.id).action).toBe('A.')
  expect(getDraftSet(db, set.id)!.drafts.map((item) => item.action)).toEqual(['C.', 'B, reworded.'])
  expect(() => updateDraft(db, a!.id, { action: 'x' })).toThrow(DraftNotFound)
})

test('committing saves the ticked drafts as accepted facts in draft order after the role’s facts, and closes the set', () => {
  saveFacts(db, [{ company: 'Acme', role: 'Data Engineer', project: 'Old', category: 'action', action: 'Earlier.', basis: 'stated', sort_order: 40 }],
    { status: 'accepted' })
  const set = openWith([draft('A.'), draft('B.'), inferred])
  const [a, b, c] = set.drafts
  updateDraft(db, b!.id, { selected: false })
  reorderDrafts(db, set.id, [c!.id, b!.id, a!.id])
  const { set: closed, facts } = commitDraftSet(db, set.id)
  expect(closed.status).toBe('saved')
  expect(closed.closed_at).not.toBeNull()
  expect(facts.map((fact) => [fact.action, fact.sort_order, fact.status, fact.company, fact.role])).toEqual([
    [inferred.action, 41, 'accepted', 'Acme', 'Data Engineer'], ['A.', 42, 'accepted', 'Acme', 'Data Engineer'],
  ])
  expect(listFacts(db, { status: 'accepted' })).toHaveLength(3)
})

test('a commit is one transaction: when a fact fails, no fact is saved and the set stays open', () => {
  const set = openWith([draft('A.'), draft('B.')])
  db.exec(`CREATE TRIGGER refuse_b BEFORE INSERT ON profile_facts WHEN NEW.action = 'B.'
    BEGIN SELECT RAISE(ABORT, 'refused'); END`)
  expect(() => commitDraftSet(db, set.id)).toThrow('refused')
  expect(listFacts(db)).toEqual([])
  expect(getDraftSet(db, set.id)!.status).toBe('open')
})

test('a set with no ticked draft refuses to commit; discard closes it and saves nothing', () => {
  const set = openWith([draft('A.', { selected: false })])
  expect(() => commitDraftSet(db, set.id)).toThrow('no selected draft')
  expect(discardDraftSet(db, set.id).status).toBe('discarded')
  expect(listFacts(db)).toEqual([])
})

test('a closed set refuses every edit', () => {
  const set = openWith([draft('A.'), draft('B.')])
  const [a, b] = set.drafts
  commitDraftSet(db, set.id)
  for (const edit of [
    () => saveDrafts(db, set.id, [draft('C.')]), () => updateDraft(db, a!.id, { action: 'x' }), () => deleteDraft(db, b!.id),
    () => reorderDrafts(db, set.id, [b!.id, a!.id]), () => commitDraftSet(db, set.id), () => discardDraftSet(db, set.id),
  ]) expect(edit).toThrow(DraftSetClosed)
  expect(listFacts(db)).toHaveLength(2)
})

test('listDraftSets lists newest first and filters by status', () => {
  const first = openWith([draft('A.')])
  const second = openWith([draft('B.')])
  discardDraftSet(db, first.id)
  expect(listDraftSets(db).map((set) => set.id)).toEqual([second.id, first.id])
  expect(listDraftSets(db, { status: 'open' }).map((set) => set.id)).toEqual([second.id])
  expect(listDraftSets(db, { status: 'discarded' })[0]!.drafts.map((item) => item.action)).toEqual(['A.'])
})

test('the dashboard API lists, reads, edits, reorders, deletes and commits drafts', () => {
  const set = openWith([draft('A.'), draft('B.'), draft('C.')])
  const [a, b, c] = set.drafts
  expect(api('GET', '/api/fact-drafts', undefined, 'status=open')).toMatchObject({ status: 200, body: { sets: [{ id: set.id }] } })
  expect(api('GET', '/api/fact-drafts', undefined, 'status=saved').body).toEqual({ sets: [] })
  expect(api('GET', '/api/fact-drafts', undefined, 'status=merged').status).toBe(400)
  expect(api('GET', `/api/fact-drafts/${set.id}`)).toMatchObject({ status: 200, body: { set: { id: set.id, status: 'open' } } })
  expect(api('GET', '/api/fact-drafts/999').status).toBe(404)
  expect(api('PATCH', `/api/fact-drafts/drafts/${a!.id}`, { action: 'A, reworded.', selected: false }))
    .toMatchObject({ status: 200, body: { draft: { action: 'A, reworded.', selected: false } } })
  expect(api('PATCH', `/api/fact-drafts/drafts/${a!.id}`, { company: 'Other' }).status).toBe(400)
  expect(api('PATCH', `/api/fact-drafts/drafts/${a!.id}`, { basis: 'inferred' }).status).toBe(400)
  expect(api('PATCH', '/api/fact-drafts/drafts/999', { action: 'x' }).status).toBe(404)
  expect(api('POST', `/api/fact-drafts/${set.id}/reorder`, { ids: [c!.id, b!.id, a!.id] }).body.set.drafts.map((item: Json) => item.id))
    .toEqual([c!.id, b!.id, a!.id])
  expect(api('POST', `/api/fact-drafts/${set.id}/reorder`, { ids: [c!.id] }).status).toBe(400)
  expect(api('DELETE', `/api/fact-drafts/drafts/${b!.id}`)).toMatchObject({ status: 200, body: { deleted: { id: b!.id } } })
  const committed = api('POST', `/api/fact-drafts/${set.id}/commit`)
  expect(committed.status).toBe(200)
  expect(committed.body.set.status).toBe('saved')
  expect(committed.body.facts.map((fact: Json) => [fact.action, fact.status])).toEqual([['C.', 'accepted']])
})

test('the dashboard API refuses edits to a closed set with 409 and discards an open one', () => {
  const saved = openWith([draft('A.')])
  api('POST', `/api/fact-drafts/${saved.id}/commit`)
  const draftId = saved.drafts[0]!.id
  for (const [method, path, body] of [
    ['PATCH', `/api/fact-drafts/drafts/${draftId}`, { action: 'x' }], ['DELETE', `/api/fact-drafts/drafts/${draftId}`, undefined],
    ['POST', `/api/fact-drafts/${saved.id}/reorder`, { ids: [draftId] }], ['POST', `/api/fact-drafts/${saved.id}/commit`, undefined],
    ['POST', `/api/fact-drafts/${saved.id}/discard`, undefined],
  ] as const) {
    const res = api(method, path, body)
    expect(res.status).toBe(409)
    expect(res.body.error).toContain('is saved')
  }
  const open = openWith([draft('B.')])
  expect(api('POST', `/api/fact-drafts/${open.id}/discard`)).toMatchObject({ status: 200, body: { set: { status: 'discarded' } } })
  expect(api('POST', '/api/fact-drafts/999/commit').status).toBe(404)
})

test('draft mutations over HTTP need the dashboard header and a same-origin request', async () => {
  const set = openWith([draft('A.')])
  const dash = await startDashboard({ home: box.home, port: 0, open: false, out: () => undefined })
  try {
    const commit = (headers: Record<string, string>) => fetch(`${dash.url}/api/fact-drafts/${set.id}/commit`, { method: 'POST', headers })
    expect((await commit({})).status).toBe(403)
    expect((await commit({ 'X-JobDuck-Dashboard': '1', Origin: 'http://example.com' })).status).toBe(403)
    expect(getDraftSet(db, set.id)!.status).toBe('open')
    const ok = await commit({ 'X-JobDuck-Dashboard': '1', Origin: dash.url })
    expect(ok.status).toBe(200)
    expect(getDraftSet(db, set.id)!.status).toBe('saved')
    expect((await fetch(`${dash.url}/api/fact-drafts?status=saved`).then((res) => res.json()) as Json).sets[0].id).toBe(set.id)
  } finally {
    await dash.close()
  }
})

test('a run is the dashboard\'s only when JOBDUCK_RUN_SOURCE is dashboard, else the agent\'s', () => {
  expect(runSourceFromEnv({ JOBDUCK_RUN_SOURCE: 'dashboard' })).toBe('dashboard')
  expect(runSourceFromEnv({})).toBe('agent')
  expect(runSourceFromEnv({ JOBDUCK_RUN_SOURCE: 'cli' })).toBe('agent')
  expect(runSourceFromEnv({ JOBDUCK_RUN_SOURCE: '' })).toBe('agent')
})
