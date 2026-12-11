import { describe, expect, test } from 'bun:test'
import {
  CATEGORY_CHOICES, groupSkills, LEVEL_CHOICES, levelFromValue, levelValue, marketShareText, NO_LEVEL, type ProfileSkill,
  SKILL_CATEGORIES, sinceValid, skillBody, skillEditOf, skillPatch, yearsText,
} from '../web/src/lib/skills'
import { PROFILE_SECTIONS } from '../web/src/views/profile/profile-sections'
import { CVS_TABS, cvsTab, cvsTabHref, FACTS_HREF } from '../web/src/lib/cvs'
import { routeFromHash } from '../web/src/lib/routing'

const skill = (overrides: Partial<ProfileSkill>): ProfileSkill => ({
  id: 1, name: 'PyTorch', key: 'pytorch', category: 'ML & AI', source: 'market', status: 'proposed', level: null,
  market_share: null, target_title: null, since: null, years: null, sort_order: 1, revision_id: 1, updated_at: '2026-01-01T00:00:00.000Z', ...overrides,
})

describe('the Skills page helpers', () => {
  test("a proposed skill's market share reads as a whole percent of its target title's postings", () => {
    expect(marketShareText({ market_share: 0.62, target_title: 'Staff ML Engineer' })).toBe('in 62% of Staff ML Engineer postings')
    expect(marketShareText({ market_share: 0.005, target_title: 'Data Engineer' })).toBe('in 1% of Data Engineer postings')
    expect(marketShareText({ market_share: 1, target_title: null })).toBe('in 100% of postings')
    expect(marketShareText({ market_share: null, target_title: 'Data Engineer' })).toBe('Asked by a Data Engineer application')
    expect(marketShareText({ market_share: null, target_title: null })).toBeNull()
  })

  test('skills group by category in the category order, one status at a time, proposed ones most common first', () => {
    const skills = [
      skill({ id: 1, name: 'Go', category: 'Languages', market_share: 0.2 }),
      skill({ id: 2, name: 'PyTorch', category: 'ML & AI', market_share: 0.6 }),
      skill({ id: 3, name: 'Python', category: 'Languages', market_share: 0.9 }),
      skill({ id: 4, name: 'SQL', category: 'Other', status: 'accepted' }),
      skill({ id: 5, name: 'Rust', category: 'Languages', status: 'accepted' }),
      skill({ id: 6, name: 'COBOL', category: 'Languages', status: 'rejected' }),
    ]
    expect(groupSkills(skills, 'proposed').map((group) => [group.category, group.skills.map((s) => s.name)])).toEqual([
      ['Languages', ['Python', 'Go']], ['ML & AI', ['PyTorch']],
    ])
    expect(groupSkills(skills, 'accepted').map((group) => [group.category, group.skills.map((s) => s.name)])).toEqual([
      ['Languages', ['Rust']], ['Other', ['SQL']],
    ])
    expect(groupSkills([], 'accepted')).toEqual([])
  })

  test('the Level picker maps No Level to null and offers every level; Category offers all seven, Other last', () => {
    expect(LEVEL_CHOICES.map(([value]) => value)).toEqual([NO_LEVEL, 'familiar', 'proficient', 'expert'])
    expect(LEVEL_CHOICES.map(([, label]) => label)).toEqual(['No Level', 'Familiar', 'Proficient', 'Expert'])
    expect(levelFromValue(NO_LEVEL)).toBeNull()
    expect(levelFromValue('expert')).toBe('expert')
    expect(levelFromValue('guru')).toBeNull()
    expect(levelValue(null)).toBe(NO_LEVEL)
    expect(CATEGORY_CHOICES.map(([value]) => value)).toEqual([...SKILL_CATEGORIES])
    expect(SKILL_CATEGORIES.at(-1)).toBe('Other')
  })

  test('an edit sends only what changed, with the name trimmed', () => {
    const saved = skill({ name: 'PyTorch', category: 'ML & AI', level: null, status: 'accepted' })
    expect(skillPatch(saved, { name: ' PyTorch ', category: 'ML & AI', level: null, since: ' ' })).toEqual({})
    expect(skillPatch(saved, { name: 'PyTorch Lightning', category: 'Tools', level: 'expert', since: '' }))
      .toEqual({ name: 'PyTorch Lightning', category: 'Tools', level: 'expert' })
    expect(skillPatch({ ...saved, level: 'expert' }, { name: 'PyTorch', category: 'ML & AI', level: null, since: '' })).toEqual({ level: null })
  })

  test('First Used sends a trimmed YYYY or YYYY-MM, a blank one clears it, and a bad one is caught before saving', () => {
    const saved = skill({ status: 'accepted', since: '2019' })
    expect(skillEditOf(saved).since).toBe('2019')
    expect(skillEditOf(skill({})).since).toBe('')
    expect(skillPatch(saved, { ...skillEditOf(saved), since: ' 2018-06 ' })).toEqual({ since: '2018-06' })
    expect(skillPatch(saved, { ...skillEditOf(saved), since: '' })).toEqual({ since: null })
    expect(skillBody({ name: ' Go ', category: 'Languages', level: null, since: '' })).toEqual({ name: 'Go', category: 'Languages', level: null, since: null })
    for (const since of ['', '2019', '2019-06', ' 2019 ']) expect(sinceValid(since)).toBe(true)
    for (const since of ['19', '2019-13', '2019/06']) expect(sinceValid(since)).toBe(false)
  })

  test('years read as a count with its unit, and nothing when unknown', () => {
    expect(yearsText(4)).toBe('4 Years')
    expect(yearsText(1)).toBe('1 Year')
    expect(yearsText(0)).toBe('0 Years')
    expect(yearsText(null)).toBeNull()
  })

  test('the CVs page has the tabs CVs, Experience Facts and Skills, each reachable by its hash', () => {
    expect(CVS_TABS.map(({ id, label }) => [id, label])).toEqual([['cvs', 'CVs'], ['facts', 'Experience Facts'], ['skills', 'Skills']])
    expect(CVS_TABS.map(({ id }) => cvsTabHref(id))).toEqual(['#cvs', '#cvs/facts', '#cvs/skills'])
    for (const { id } of CVS_TABS) expect(cvsTab(routeFromHash(cvsTabHref(id)).section)).toBe(id)
    expect(FACTS_HREF).toBe('#cvs/facts')
  })

  test('an unknown CVs page section opens the CVs tab', () => {
    expect(cvsTab(null)).toBe('cvs')
    expect(cvsTab('nowhere')).toBe('cvs')
  })

  test('Profile no longer has Experience Facts or Skills sections', () => {
    const slugs = PROFILE_SECTIONS.flatMap((group) => group.items.map((item) => item.slug))
    expect(slugs).not.toContain('facts')
    expect(slugs).not.toContain('skills')
    expect(PROFILE_SECTIONS.map((group) => group.label)).not.toContain('Experience')
  })
})
