import { describe, expect, test } from 'bun:test'
import { FILL_GAPS as SERVER_FILL_GAPS, MAX_DRAFTS_PER_SET as SERVER_MAX_DRAFTS, MAX_NOTE_LENGTH } from '../src/engine/db/fact-drafts'
import { DASHBOARD_EXPAND_CAP } from '../src/dashboard/agent'
import {
  EXPAND_CAP,
  FILL_GAPS,
  MAX_DRAFTS_PER_SET,
  MAX_NOTE_CHARS,
  ageText,
  defaultExpandCount,
  draftSetIdFromQuery,
  expandTarget,
  experienceRoles,
  isRoleFact,
  selectedCount,
  targetLabel,
} from '../web/src/lib/fact-drafts'
import { routeFromHash } from '../web/src/lib/routing'
import { draftsHref } from '../web/src/lib/agent-chat'
import { sameList, tagLabel, tagsOf, tagsText } from '../web/src/lib/fact-tags'
import { SOURCE_LABELS } from '../web/src/lib/fact-drafts'

describe('fact drafts web helpers', () => {
  test('match the engine contract', () => {
    expect(FILL_GAPS).toBe(SERVER_FILL_GAPS)
    expect(MAX_DRAFTS_PER_SET).toBe(SERVER_MAX_DRAFTS)
    expect(MAX_NOTE_CHARS).toBe(MAX_NOTE_LENGTH)
  })

  test('Expand defaults to five more bullets, capped at ten', () => {
    expect(defaultExpandCount(0)).toBe(5)
    expect(defaultExpandCount(3)).toBe(8)
    expect(defaultExpandCount(5)).toBe(EXPAND_CAP)
    expect(defaultExpandCount(9)).toBe(EXPAND_CAP)
    expect(defaultExpandCount(10)).toBe(EXPAND_CAP)
    expect(defaultExpandCount(14)).toBe(EXPAND_CAP)
    expect(EXPAND_CAP).toBe(DASHBOARD_EXPAND_CAP)
  })

  test('targets read in Title Case', () => {
    expect(targetLabel(FILL_GAPS)).toBe('Fill Gaps')
    expect(targetLabel(expandTarget(6))).toBe('Expand To 6 Bullets')
    expect(targetLabel(expandTarget(1))).toBe('Expand To 1 Bullet')
  })

  test('the drafts query names a positive set id, and the drafts link round-trips through the route', () => {
    expect(draftSetIdFromQuery('drafts=12')).toBe(12)
    expect(draftSetIdFromQuery(undefined)).toBeNull()
    for (const bad of ['drafts=0', 'drafts=-1', 'drafts=1.5', 'drafts=abc', 'other=3']) expect(draftSetIdFromQuery(bad)).toBeNull()
    const route = routeFromHash(draftsHref(7))
    expect(route).toEqual({ view: 'profile', section: 'facts', query: 'drafts=7' })
    expect(draftSetIdFromQuery(route.query)).toBe(7)
  })

  test('experience roles keep their profile index and skip entries without a company or title', () => {
    const roles = experienceRoles([
      { title: ' Analyst ', company: 'Example Co' },
      { title: 'Freelancer' },
      'not a record',
      { title: 'Data Engineer', company: ' Acme ' },
    ])
    expect(roles).toEqual([
      { index: 0, company: 'Example Co', title: 'Analyst' },
      { index: 3, company: 'Acme', title: 'Data Engineer' },
    ])
    expect(experienceRoles(undefined)).toEqual([])
  })

  test('a fact belongs to a role by company and title, case and spacing aside', () => {
    const role = { company: 'Acme', title: 'Data Engineer' }
    expect(isRoleFact({ company: 'acme ', role: 'data engineer' }, role)).toBe(true)
    expect(isRoleFact({ company: 'Acme', role: 'Analyst' }, role)).toBe(false)
    expect(isRoleFact({ company: null, role: 'Data Engineer' }, role)).toBe(false)
  })

  test('selected count and age text', () => {
    expect(selectedCount({ drafts: [{ selected: true }, { selected: false }, { selected: true }] as never })).toBe(2)
    const now = Date.parse('2026-01-02T12:00:00Z')
    expect(ageText('2026-01-02T11:59:40Z', now)).toBe('just now')
    expect(ageText('2026-01-02T11:30:00Z', now)).toBe('30 min ago')
    expect(ageText('2026-01-02T09:00:00Z', now)).toBe('3 h ago')
    expect(ageText('2026-01-01T12:00:00Z', now)).toBe('1 day ago')
  })
})

describe('draft editor tags', () => {
  test('the editor shows the read view labels and saves the same keys back', () => {
    const keys = ['data_pipelines', 'batch_processing', 'sql']
    expect(tagsText(keys)).toBe('data pipelines, batch processing, sql')
    expect(tagsText(keys).split(', ')).toEqual(keys.map(tagLabel))
    expect(tagsOf(tagsText(keys))).toEqual(keys)
    expect(sameList(tagsOf(tagsText(keys)), keys)).toBe(true)
    expect(tagsOf('data pipelines, Stream Processing')).toEqual(['data_pipelines', 'stream_processing'])
    expect(tagsText([])).toBe('')
    expect(tagsOf('')).toEqual([])
  })

  test('the source reads in Title Case', () => {
    expect(SOURCE_LABELS).toEqual({ dashboard: 'From The Dashboard', agent: 'From Your Agent' })
  })
})
