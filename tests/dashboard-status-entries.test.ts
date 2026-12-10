import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { type Sandbox, migratedDb, sandbox } from './helpers'
import { handleApi } from '../src/dashboard/api'
import type { Db } from '../src/engine/db/client'
import { createApplication, getApplication, listEvents, setStatus } from '../src/engine/db/applications'
import { INTERVIEW_STAGES, OFFER_STAGES, STAGE_OUTCOMES } from '../src/engine/db/interviews'
import { recordFollowUp } from '../src/engine/db/follow-ups'
import { upsertPosting } from '../src/engine/db/postings'
import { statusActions } from '../web/src/lib/board'
import {
  BULK_TARGETS, CLOSE_TARGETS, type DialogScope, type TimelineItem, dialogScope, effectiveDate, entryDraft, entryLabel,
  entryPatch, groupLatest, groupNote, groupTimeline, isEntryDate, isTimelineGroup, itemHolds, needsDate, revertsTo, statusRequest,
  timelineLabel, timelineOrder, undoableEntryId,
} from '../web/src/lib/status-entries'
import type { ApplicationEvent, StageTypes } from '../web/src/lib/types'

const types: StageTypes = { interviewing: [...INTERVIEW_STAGES], offered: [...OFFER_STAGES], outcomes: [...STAGE_OUTCOMES] }

const event = (id: number, patch: Partial<ApplicationEvent> = {}): ApplicationEvent => ({
  id, from_status: 'saved', to_status: 'applied', note: null, source: 'dashboard', stage_type: null, scheduled_at: null,
  outcome: null, occurred_at: null, kind: null, round_id: null, created_at: '2026-01-01T12:00:00.000Z', ...patch,
})

describe('dialogScope', () => {
  test('Move to interviewing offers interview stage types only', () => {
    expect(dialogScope('interviewing', types)).toEqual({ stageKind: 'interviewing', options: INTERVIEW_STAGES, initial: 'information' })
  })

  test('Mark offer offers verbal and written', () => {
    expect(dialogScope('offered', types)).toEqual({ stageKind: 'offered', options: ['verbal', 'written'], initial: 'verbal' })
  })

  test('Mark applied and Mark accepted offer only their own status', () => {
    expect(dialogScope('applied', types)).toEqual({ stageKind: null, options: ['applied'], initial: 'applied' })
    expect(dialogScope('accepted', types)).toEqual({ stageKind: null, options: ['accepted'], initial: 'accepted' })
  })

  test('Reject, Withdraw and No response offer one of the three, prefilled from the action', () => {
    for (const target of CLOSE_TARGETS) expect(dialogScope(target, types)).toEqual({ stageKind: null, options: CLOSE_TARGETS, initial: target })
    expect(CLOSE_TARGETS.map(entryLabel)).toEqual(['Rejected', 'Withdrew', 'No response'])
  })

  test('every status action maps to a scope whose options include its prefilled choice', () => {
    for (const status of ['saved', 'pending', 'applied', 'interviewing', 'offered']) {
      const { advance, close } = statusActions(status)
      for (const action of [...advance, ...close]) {
        const scope = dialogScope(action.target, types)
        expect(scope.options).toContain(scope.initial)
      }
    }
  })

  test('stage scopes wait for the stage types', () => {
    expect(dialogScope('interviewing', null)).toEqual({ stageKind: 'interviewing', options: [], initial: '' })
  })

  test('bulk offers the status-only targets plus interviewing and offered, all as status changes', () => {
    expect(BULK_TARGETS).toEqual(['applied', 'interviewing', 'offered', 'accepted', 'deny_by_employer', 'deny_by_candidate', 'no_response'])
    expect(dialogScope('interviewing', types, true)).toEqual({ stageKind: null, options: BULK_TARGETS, initial: 'interviewing' })
  })
})

test('isEntryDate takes real YYYY-MM-DD dates only', () => {
  expect(isEntryDate('2026-03-01')).toBe(true)
  expect(isEntryDate('2024-02-29')).toBe(true)
  for (const bad of ['', '2026-02-30', '2026-13-01', '03/01/2026', '2026-03-01T10:00:00Z', 'today']) expect(isEntryDate(bad)).toBe(false)
})

describe('statusRequest', () => {
  const status: DialogScope = { stageKind: null, options: ['applied'], initial: 'applied' }
  const stage: DialogScope = { stageKind: 'interviewing', options: INTERVIEW_STAGES, initial: 'phone_screen' }

  test('a status-only change PATCHes the status with occurred_at', () => {
    expect(statusRequest(7, status, { choice: 'applied', date: '2026-03-01', note: '' }, 'v1')).toEqual({
      method: 'PATCH', path: '/api/applications/7', body: { status: 'applied', occurred_at: '2026-03-01', expected_updated_at: 'v1' },
    })
    expect(statusRequest(7, status, { choice: 'applied', date: '2026-03-01', note: 'Referral' }, 'v1').body.note).toBe('Referral')
  })

  test('a stage-backed change POSTs a stage with scheduled_at', () => {
    expect(statusRequest(7, stage, { choice: 'phone_screen', date: '2026-03-05', note: '' }, 'v1')).toEqual({
      method: 'POST', path: '/api/applications/7/stages',
      body: { kind: 'interviewing', stage_type: 'phone_screen', scheduled_at: '2026-03-05', expected_updated_at: 'v1' },
    })
  })

  test('refuses to build a request without a valid date', () => {
    expect(() => statusRequest(7, status, { choice: 'applied', date: '', note: '' }, 'v1')).toThrow('Pick the date')
    expect(() => statusRequest(7, stage, { choice: 'technical', date: '2026-02-30', note: '' }, 'v1')).toThrow('Pick the date')
  })

  test('No response needs no date and leaves occurred_at out; the other close targets still need one', () => {
    const close = dialogScope('no_response', types)
    expect(needsDate(close, 'no_response')).toBe(false)
    expect(statusRequest(7, close, { choice: 'no_response', date: '', note: '' }, 'v1')).toEqual({
      method: 'PATCH', path: '/api/applications/7', body: { status: 'no_response', expected_updated_at: 'v1' },
    })
    expect(statusRequest(7, close, { choice: 'no_response', date: '', note: 'Ghosted' }, 'v1').body).not.toHaveProperty('occurred_at')
    for (const choice of ['deny_by_employer', 'deny_by_candidate']) {
      expect(needsDate(close, choice)).toBe(true)
      expect(() => statusRequest(7, close, { choice, date: '', note: '' }, 'v1')).toThrow('Pick the date')
    }
    const bulk = dialogScope('applied', types, true)
    expect(needsDate(bulk, 'no_response')).toBe(false)
    expect(statusRequest(7, bulk, { choice: 'no_response', date: '', note: '' }, 'v1').body).not.toHaveProperty('occurred_at')
    expect(needsDate(bulk, 'applied')).toBe(true)
    expect(() => statusRequest(7, bulk, { choice: 'applied', date: '', note: '' }, 'v1')).toThrow('Pick the date')
  })
})

describe('timeline helpers', () => {
  test('the effective date is occurred_at, else scheduled_at, else created_at', () => {
    expect(effectiveDate(event(1, { occurred_at: '2026-02-01', scheduled_at: '2026-03-01' }))).toBe('2026-02-01')
    expect(effectiveDate(event(1, { scheduled_at: '2026-03-01' }))).toBe('2026-03-01')
    expect(effectiveDate(event(1))).toBe('2026-01-01T12:00:00.000Z')
  })

  test('timelineOrder sorts newest effective date first, then newest id', () => {
    const events = [
      event(1, { created_at: '2026-01-10T00:00:00.000Z' }),
      event(2, { occurred_at: '2025-12-01' }),
      event(3, { stage_type: 'technical', to_status: 'interviewing', scheduled_at: '2026-02-01' }),
      event(4, { occurred_at: '2026-01-20' }),
      event(5, { occurred_at: '2026-01-20' }),
    ]
    expect(timelineOrder(events).map((item) => item.id)).toEqual([3, 5, 4, 1, 2])
    expect(events.map((item) => item.id)).toEqual([1, 2, 3, 4, 5])
  })

  test('only the newest entry is undoable, and only when it is a non-stage status change', () => {
    const created = event(1, { from_status: null, to_status: 'saved' })
    const applied = event(2, { occurred_at: '2026-01-01' })
    const stage = event(3, { from_status: 'applied', to_status: 'interviewing', stage_type: 'technical' })
    expect(undoableEntryId([created])).toBeNull()
    expect(undoableEntryId([created, applied])).toBe(2)
    expect(undoableEntryId([applied, created])).toBe(2)
    expect(undoableEntryId([created, applied, stage])).toBeNull()
    expect(undoableEntryId([])).toBeNull()
  })

  test('follow-up rows are skipped, so undo targets the newest status entry as the server does', () => {
    const created = event(1, { from_status: null, to_status: 'saved' })
    const applied = event(2, { occurred_at: '2026-01-01' })
    const thankYou = event(3, { from_status: 'applied', to_status: 'applied', kind: 'thank_you_sent', round_id: 2 })
    const followUp = event(4, { from_status: 'applied', to_status: 'applied', kind: 'follow_up_sent', round_id: 2 })
    expect(undoableEntryId([created, applied, thankYou, followUp])).toBe(2)
    expect(undoableEntryId([followUp, applied, created])).toBe(2)
    expect(undoableEntryId([created, thankYou, followUp])).toBeNull()
    expect(undoableEntryId([thankYou, followUp])).toBeNull()
  })

  test('undoing a move out of pending goes back to saved', () => {
    expect(revertsTo(event(1, { from_status: 'pending' }))).toBe('saved')
    expect(revertsTo(event(1, { from_status: 'interviewing', to_status: 'offered' }))).toBe('interviewing')
  })

  test('entryPatch sends only what changed and needs a valid date', () => {
    const original = entryDraft(event(1, { occurred_at: '2026-03-01', note: 'Old' }), (value) => value.slice(0, 10))
    expect(original).toEqual({ date: '2026-03-01', note: 'Old' })
    expect(entryPatch(original, original)).toBeNull()
    expect(entryPatch(original, { date: '2026-03-02', note: 'Old' })).toEqual({ occurred_at: '2026-03-02' })
    expect(entryPatch(original, { date: '2026-03-01', note: ' ' })).toEqual({ note: null })
    expect(entryPatch(original, { date: '', note: 'New' })).toBeNull()
  })

  test('editing the note of an undated No response entry sends only the note', () => {
    const silent = event(2, { from_status: 'applied', to_status: 'no_response' })
    const original = entryDraft(silent, (value) => value.slice(0, 10))
    expect(original).toEqual({ date: '2026-01-01', note: '' })
    expect(entryPatch(original, { ...original, note: 'Never heard back' })).toEqual({ note: 'Never heard back' })
  })
})

describe('groupTimeline', () => {
  const at = (minute: string) => `2026-01-05T16:${minute}:00.000Z`
  const pendingRun = () => [
    event(69, { from_status: null, to_status: 'saved', created_at: at('41') }),
    event(70, { from_status: 'saved', to_status: 'pending', note: 'Stopped at the login wall', created_at: at('41') }),
    event(71, { from_status: 'pending', to_status: 'pending', note: 'Signed in, questions filled', created_at: at('46') }),
    event(72, { from_status: 'pending', to_status: 'pending', note: 'Questions submitted', created_at: at('48') }),
    event(73, { from_status: 'pending', to_status: 'pending', note: 'Final step bounced back', created_at: at('49') }),
    event(74, { from_status: 'pending', to_status: 'pending', note: 'Resume required', created_at: at('50') }),
  ]
  const groupAt = (items: TimelineItem[], index: number) => {
    const item = items[index]
    if (!item || !isTimelineGroup(item)) throw new Error(`expected a group at ${index}`)
    return item
  }
  const ids = (items: TimelineItem[]) =>
    items.map((item) => (isTimelineGroup(item) ? [item.head.id, ...item.updates.map((update) => update.id)] : item.id))

  test('a pending head and its pending → pending updates collapse to one group, updates oldest first', () => {
    const items = groupTimeline(pendingRun())
    expect(ids(items)).toEqual([[70, 71, 72, 73, 74], 69])
    const group = groupAt(items, 0)
    expect(group.updates).toHaveLength(4)
    expect(groupLatest(group).id).toBe(74)
  })

  test('the group shows the latest reason, falling back to an earlier one when the latest has none', () => {
    const group = groupAt(groupTimeline(pendingRun()), 0)
    expect(groupNote(group)).toBe('Resume required')
    expect(groupNote({ head: group.head, updates: [...group.updates.slice(0, 3), event(75, { from_status: 'pending', to_status: 'pending' })] }))
      .toBe('Final step bounced back')
  })

  test('the run ends at the next status change, which stays its own entry', () => {
    const events = [...pendingRun(), event(75, { from_status: 'pending', to_status: 'applied', note: 'Applied', created_at: at('53') })]
    expect(ids(groupTimeline(events))).toEqual([75, [70, 71, 72, 73, 74], 69])
    expect(undoableEntryId(events)).toBe(75)
  })

  test('undo still targets the newest status event, and the group holding it gets the Undo button', () => {
    const events = pendingRun()
    const undoable = undoableEntryId(events)
    expect(undoable).toBe(74)
    const items = groupTimeline(events)
    const group = groupAt(items, 0)
    expect(itemHolds(group, undoable)).toBe(true)
    expect(items.slice(1).some((item) => itemHolds(item, undoable))).toBe(false)
    expect(itemHolds(group, null)).toBe(false)
  })

  test('follow-up rows do not break a run and are left as their own entries', () => {
    const events = [
      ...pendingRun().slice(0, 3),
      event(80, { from_status: 'pending', to_status: 'pending', kind: 'follow_up_sent', created_at: at('47') }),
      event(81, { from_status: 'pending', to_status: 'pending', note: 'Later update', created_at: at('55') }),
    ]
    expect(ids(groupTimeline(events))).toEqual([[70, 71, 81], 80, 69])
  })

  test('a pending → pending row without a head stays alone, labelled as a reason update', () => {
    const orphan = event(5, { from_status: 'pending', to_status: 'pending', note: 'Still waiting' })
    expect(groupTimeline([orphan])).toEqual([orphan])
    expect(timelineLabel(orphan)).toBe('Pending reason updated')
    expect(groupTimeline(pendingRun()).flatMap((item) => (isTimelineGroup(item) ? [item.head, ...item.updates] : [item]))
      .map(timelineLabel)).not.toContain('pending → pending')
  })

  test('a pending head with no updates stays a plain entry', () => {
    const events = pendingRun().slice(0, 2)
    expect(groupTimeline(events)).toEqual(timelineOrder(events))
  })

  test('events outside a pending run are untouched and keep timelineOrder', () => {
    const events = [
      event(1, { created_at: '2026-01-10T00:00:00.000Z' }),
      event(2, { occurred_at: '2025-12-01' }),
      event(3, { stage_type: 'technical', to_status: 'interviewing', scheduled_at: '2026-02-01' }),
      event(4, { occurred_at: '2026-01-20' }),
      event(5, { occurred_at: '2026-01-20' }),
    ]
    expect(groupTimeline(events)).toEqual(timelineOrder(events))
    expect(timelineLabel(event(1))).toBe('saved → applied')
    expect(timelineLabel(event(9, { from_status: null, to_status: 'saved' }))).toBe('Created as saved')
  })

  test('a creation event straight to applied shows alone as Created as applied, which cannot be undone', () => {
    const created = event(1, { from_status: null, to_status: 'applied', occurred_at: '2026-11-30' })
    expect(groupTimeline([created])).toEqual([created])
    expect(timelineLabel(created)).toBe('Created as applied')
    expect(undoableEntryId([created])).toBeNull()
  })
})

describe('requests the dialog builds are accepted by the API', () => {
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

  const call = (method: string, path: string, body: unknown) =>
    handleApi({ db, home: box.home }, { method, path, query: new URLSearchParams(), body })

  test('Mark applied, Move to interviewing, Mark offer and Reject each record the chosen date', () => {
    const posting = upsertPosting(db, { source: 'manual', url: 'https://acme.com/jobs/1', title: 'Engineer', company: 'Acme' })
    const { id } = createApplication(db, { postingId: posting.id })
    const steps: [string, string, string][] = [
      ['applied', 'applied', '2026-03-01'],
      ['interviewing', 'technical', '2026-03-05'],
      ['offered', 'written', '2026-03-20'],
      ['deny_by_candidate', 'deny_by_candidate', '2026-03-25'],
    ]
    for (const [target, choice, date] of steps) {
      const request = statusRequest(id, dialogScope(target, types), { choice, date, note: '' }, getApplication(db, id)!.updated_at)
      const response = call(request.method, request.path, request.body)
      expect(response.status).toBe(200)
      expect(getApplication(db, id)!.status as string).toBe(target)
      expect(effectiveDate(listEvents(db, id).at(-1)! as ApplicationEvent)).toBe(date)
    }
    expect(getApplication(db, id)).toMatchObject({ applied_at: '2026-03-01', closed_at: '2026-03-25' })

    const undo = undoableEntryId(listEvents(db, id) as ApplicationEvent[])!
    expect(call('DELETE', `/api/events/${undo}`, { expected_updated_at: getApplication(db, id)!.updated_at }).status).toBe(200)
    expect(getApplication(db, id)!.status).toBe('offered')
  })

  test('after a recorded follow-up, undo targets the newest status entry and the API accepts it', () => {
    const posting = upsertPosting(db, { source: 'manual', url: 'https://acme.com/jobs/3', title: 'Engineer', company: 'Acme' })
    const { id } = createApplication(db, { postingId: posting.id, status: 'applied' })
    for (const [target, choice, date] of [['interviewing', 'technical', '2026-05-01'], ['deny_by_employer', 'deny_by_employer', '2026-05-04']]) {
      const request = statusRequest(id, dialogScope(target!, types), { choice: choice!, date: date!, note: '' }, getApplication(db, id)!.updated_at)
      expect(call(request.method, request.path, request.body).status).toBe(200)
    }
    const round = listEvents(db, id).find((entry) => entry.stage_type === 'technical')!
    const denied = listEvents(db, id).at(-1)!
    const followUp = recordFollowUp(db, { roundId: round.id, kind: 'follow_up_sent', sentAt: '2026-05-05' })

    const undo = undoableEntryId(listEvents(db, id) as ApplicationEvent[])
    expect(undo).not.toBe(followUp.id)
    expect(undo).toBe(denied.id)
    expect(call('DELETE', `/api/events/${undo}`, { expected_updated_at: getApplication(db, id)!.updated_at }).status).toBe(200)
    expect(getApplication(db, id)!.status).toBe('interviewing')
  })

  test('undoing a closing entry while a reapplication on the same posting is open answers 409 and changes nothing', () => {
    const posting = upsertPosting(db, { source: 'manual', url: 'https://acme.com/jobs/5', title: 'Engineer', company: 'Acme' })
    const { id } = createApplication(db, { postingId: posting.id, status: 'applied' })
    setStatus(db, id, 'deny_by_employer')
    const reapplied = createApplication(db, { postingId: posting.id, status: 'applied', reappliedFrom: id })
    const before = { old: getApplication(db, id), events: listEvents(db, id), reapplied: getApplication(db, reapplied.id) }

    const undo = undoableEntryId(listEvents(db, id) as ApplicationEvent[])!
    const response = call('DELETE', `/api/events/${undo}`, { expected_updated_at: getApplication(db, id)!.updated_at })
    expect(response.status).toBe(409)
    expect(JSON.stringify(response.body)).toContain(`close or delete application ${reapplied.id} first`)
    expect({ old: getApplication(db, id), events: listEvents(db, id), reapplied: getApplication(db, reapplied.id) }).toEqual(before)
  })

  test('No response from the close dialog is accepted without a date', () => {
    const posting = upsertPosting(db, { source: 'manual', url: 'https://acme.com/jobs/4', title: 'Engineer', company: 'Acme' })
    const { id } = createApplication(db, { postingId: posting.id, status: 'applied' })
    const request = statusRequest(id, dialogScope('no_response', types), { choice: 'no_response', date: '', note: '' },
      getApplication(db, id)!.updated_at)
    expect(call(request.method, request.path, request.body).status).toBe(200)
    expect(getApplication(db, id)!.status).toBe('no_response')
    expect(listEvents(db, id).at(-1)).toMatchObject({ to_status: 'no_response', occurred_at: null })
  })

  test('a bulk status change to interviewing PATCHes with occurred_at', () => {
    const posting = upsertPosting(db, { source: 'manual', url: 'https://acme.com/jobs/2', title: 'Engineer', company: 'Acme' })
    const { id } = createApplication(db, { postingId: posting.id, status: 'applied' })
    const request = statusRequest(id, dialogScope('interviewing', types, true), { choice: 'interviewing', date: '2026-04-02', note: '' },
      getApplication(db, id)!.updated_at)
    expect(request.method).toBe('PATCH')
    expect(call(request.method, request.path, request.body).status).toBe(200)
    expect(listEvents(db, id).at(-1)).toMatchObject({ to_status: 'interviewing', occurred_at: '2026-04-02' })
  })
})
