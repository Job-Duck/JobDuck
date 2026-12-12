import { describe, expect, test } from 'bun:test'
import { PENDING_ACTIONS, PENDING_BLOCKERS } from '../src/engine/applications/pending-reasons'
import type { PendingGroup as EngineGroup } from '../src/engine/applications/pending'
import {
  ALL_BLOCKERS, ANSWERED_NOTE, PENDING_ACTION_LABELS, answerKeyLabel, answerTarget, applicationCount, blockerCounts, companiesPreview,
  confirmCopy, groupNeedsAnswer, matchesBlocker, resolvedMessage, rowBlockerLabel,
} from '../web/src/lib/pending-groups'
import type { PendingGroup } from '../web/src/lib/types'
import type { StorageLike } from '../web/src/lib/board-density'
import {
  CARD_FOLD_KEYS, GROUPS_PREVIEW, followUpCount, groupCountLabel, pendingFoldTitle, readCardOpen, saveCardOpen, showMoreGroupsLabel,
  visibleGroups,
} from '../web/src/lib/card-folds'

const group = (patch: Partial<PendingGroup> = {}): PendingGroup => ({
  blocker: 'verification', label: 'Verification Needed', key: null, count: 12, ids: [9, 8, 7, 6], actions: PENDING_BLOCKERS.verification.actions,
  companies: ['Acme — Engineer', 'Example Co — Designer', 'Acme — Analyst', 'Example Co — Writer'], sample_pending_reason: 'A code was sent',
  ...patch,
})

const isTitleCase = (text: string) => text.split(/\s+/).every((word) => !/^[a-z]/.test(word))

describe('group labels', () => {
  test('a server group is assignable to the dashboard group type', () => {
    const server: EngineGroup = group()
    const client: PendingGroup = server
    expect(client.blocker).toBe('verification')
  })

  test('every action has a Title Case button label', () => {
    expect(PENDING_ACTIONS.map((action) => PENDING_ACTION_LABELS[action])).toEqual(['Close All', 'Mark Ready', 'I Applied Myself'])
    expect(isTitleCase(ANSWERED_NOTE)).toBe(true)
  })

  test('an answer key shows its profile field label, an [apply.answers] key its entry name, any other key itself', () => {
    expect(answerKeyLabel('phone')).toBe('Phone')
    expect(answerKeyLabel('apply.answers.heard_about_us')).toBe('How You Heard About Us')
    expect(answerKeyLabel('apply.answers.years_kubernetes')).toBe('years_kubernetes')
    expect(answerKeyLabel('years_rust')).toBe('years_rust')
  })

  test('counts read as one Application or many Applications', () => {
    expect(applicationCount(1)).toBe('1 Application')
    expect(applicationCount(0)).toBe('0 Applications')
    expect(resolvedMessage('close', 12)).toBe('Closed: 12 Applications')
    expect(resolvedMessage('ready', 1)).toBe('Marked Ready: 1 Application')
  })
})

describe('companiesPreview', () => {
  test('shows the first companies with their ids and counts the rest of the group as more', () => {
    expect(companiesPreview(group(), 2)).toEqual({
      shown: [{ id: 9, line: 'Acme — Engineer' }, { id: 8, line: 'Example Co — Designer' }],
      more: 10,
    })
  })

  test('a group no larger than the preview has nothing more', () => {
    expect(companiesPreview(group({ count: 1, ids: [3], companies: ['Acme — Engineer'] })).more).toBe(0)
  })
})

describe('confirmCopy', () => {
  test('close names the count and says only reapplying undoes it', () => {
    const copy = confirmCopy('close', 12)
    expect(copy.title).toBe('Close 12 Applications?')
    expect(copy.body).toContain('only applying again reopens one')
    expect(isTitleCase(copy.confirm)).toBe(true)
  })

  test('applied myself names the count and the effect', () => {
    const copy = confirmCopy('applied_myself', 1)
    expect(copy.title).toBe('Mark 1 Application As Applied?')
    expect(copy.body).toContain('applied by you')
  })
})

describe('groupNeedsAnswer', () => {
  test('only an answer group with a key not yet answered offers Answer Once', () => {
    expect(groupNeedsAnswer({ blocker: 'answer', key: 'phone', answered: false })).toBe(true)
    expect(groupNeedsAnswer({ blocker: 'answer', key: 'phone', answered: true })).toBe(false)
    expect(groupNeedsAnswer({ blocker: 'verification', key: null, answered: undefined })).toBe(false)
  })
})

describe('blocker filter', () => {
  const rows = [
    { status: 'pending', pending_blocker: 'answer' as const },
    { status: 'pending', pending_blocker: 'verification' as const },
    { status: 'pending', pending_blocker: 'answer' as const },
    { status: 'applied', pending_blocker: null },
  ]

  test('counts the pending rows per blocker in the engine order', () => {
    expect(blockerCounts(rows)).toEqual([
      { blocker: 'answer', label: 'Answer Needed', count: 2 },
      { blocker: 'verification', label: 'Verification Needed', count: 1 },
    ])
    expect(blockerCounts([])).toEqual([])
  })

  test('all blockers keeps every row, one blocker keeps only its pending rows', () => {
    expect(rows.filter((row) => matchesBlocker(row, ALL_BLOCKERS))).toHaveLength(4)
    expect(rows.filter((row) => matchesBlocker(row, 'answer'))).toHaveLength(2)
  })

  test('only a pending row shows a blocker badge', () => {
    expect(rowBlockerLabel(rows[1]!)).toBe('Verification Needed')
    expect(rowBlockerLabel(rows[3]!)).toBeNull()
  })
})

describe('answerTarget', () => {
  test('a profile field is written to the profile at its key', () => {
    const target = answerTarget('phone')
    expect(target.store).toBe('profile')
    expect(target.field.label).toBe('Phone')
    expect(target.read(target.write({ name: 'A' }, '555-0100'))).toBe('555-0100')
    expect(target.write({ name: 'A' }, '555-0100')).toEqual({ name: 'A', phone: '555-0100' })
  })

  test('a schema field kept in settings is written there', () => {
    const target = answerTarget('apply.answers.heard_about_us')
    expect(target.store).toBe('settings')
    expect(target.write({ apply: { answers: { other: 'x' } } }, 'A friend')).toEqual({ apply: { answers: { other: 'x', heard_about_us: 'A friend' } } })
  })

  test('any other key becomes an [apply.answers] entry, keeping the rest of [apply]', () => {
    const target = answerTarget('apply.answers.years.k8s')
    const written = target.write({ apply: { autonomy: 'ask', answers: { a: 'b' } }, modules: {} }, '3')
    expect(written).toEqual({ apply: { autonomy: 'ask', answers: { a: 'b', 'years.k8s': '3' } }, modules: {} })
    expect(target.read(written)).toBe('3')
    expect(answerTarget('years_rust').write({}, 'Four')).toEqual({ apply: { answers: { years_rust: 'Four' } } })
  })
})

describe('card folds', () => {
  const memoryStorage = (seed: Record<string, string> = {}): StorageLike & { data: Record<string, string> } => {
    const data = { ...seed }
    return { data, getItem: (key) => data[key] ?? null, setItem: (key, value) => { data[key] = value } }
  }
  const throwingStorage: StorageLike = {
    getItem: () => { throw new Error('blocked') },
    setItem: () => { throw new Error('blocked') },
  }

  test('every card is folded by default', () => {
    for (const key of Object.values(CARD_FOLD_KEYS)) expect(readCardOpen(key, memoryStorage())).toBe(false)
  })

  test('each card keeps its own fold state under its own key', () => {
    const storage = memoryStorage()
    saveCardOpen(CARD_FOLD_KEYS.waitingOnYou, true, storage)
    expect(readCardOpen(CARD_FOLD_KEYS.waitingOnYou, storage)).toBe(true)
    expect(readCardOpen(CARD_FOLD_KEYS.followUps, storage)).toBe(false)
    expect(readCardOpen(CARD_FOLD_KEYS.schedule, storage)).toBe(false)
    saveCardOpen(CARD_FOLD_KEYS.waitingOnYou, false, storage)
    expect(readCardOpen(CARD_FOLD_KEYS.waitingOnYou, storage)).toBe(false)
    expect(new Set(Object.values(CARD_FOLD_KEYS)).size).toBe(Object.keys(CARD_FOLD_KEYS).length)
  })

  test('a storage that throws reads as folded and saving does not throw', () => {
    expect(readCardOpen(CARD_FOLD_KEYS.schedule, throwingStorage)).toBe(false)
    expect(() => saveCardOpen(CARD_FOLD_KEYS.schedule, true, throwingStorage)).not.toThrow()
  })

  test('the folded pending row names the pending count and the group count in Title Case', () => {
    expect(pendingFoldTitle(23)).toBe('23 Pending Applications Need You')
    expect(pendingFoldTitle(1)).toBe('1 Pending Application Needs You')
    expect(groupCountLabel(7)).toBe('7 Groups')
    expect(groupCountLabel(1)).toBe('1 Group')
    expect(followUpCount(3)).toBe('3 Due')
    expect(isTitleCase(pendingFoldTitle(23))).toBe(true)
  })

  test('at most five groups show before Show More, which then shows them all', () => {
    const groups = Array.from({ length: 23 }, (_, index) => index)
    expect(GROUPS_PREVIEW).toBe(5)
    expect(visibleGroups(groups, false)).toEqual({ visible: [0, 1, 2, 3, 4], more: 18 })
    expect(visibleGroups(groups, true)).toEqual({ visible: groups, more: 0 })
    expect(visibleGroups(groups.slice(0, 5), false).more).toBe(0)
    expect(visibleGroups([], false)).toEqual({ visible: [], more: 0 })
    expect(showMoreGroupsLabel(18)).toBe('Show 18 More Groups')
    expect(showMoreGroupsLabel(1)).toBe('Show 1 More Group')
  })
})
