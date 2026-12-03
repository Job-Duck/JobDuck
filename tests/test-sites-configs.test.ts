import { describe, expect, test } from 'bun:test'
import { APPLICANT, RESUME_PARSE, TEST_ACCOUNT } from '../test-sites/data/applicant'
import { STEPWISE_EMPLOYERS } from '../test-sites/data/employers'
import { GATE_KINDS, validateSite } from '../test-sites/engine/schema'
import type { SiteConfig } from '../test-sites/engine/types'
import { POSTINGS, SITES, flowForPosting, postingsById, siteById, siteKinds } from '../test-sites/sites'

const DENIED_BRAND_NAMES = [
  'linkedin', 'indeed', 'glassdoor', 'ziprecruiter', 'monster', 'careerbuilder', 'dice', 'wellfound', 'angellist',
  'handshake', 'hiring cafe', 'hiringcafe', 'otta', 'simplyhired', 'simplify', 'jobright', 'workday', 'greenhouse',
  'lever', 'ashby', 'smartrecruiters', 'icims', 'taleo', 'successfactors', 'jobvite', 'bamboohr', 'workable',
  'recruitee', 'breezy', 'jazzhr', 'teamtailor', 'oracle', 'sap', 'adp', 'paylocity', 'personio',
]

const EXAMPLE_DOMAIN = /(^|[.@/])example\.(com|org)(\/|$)/

const flowsOf = (sites: SiteConfig[]) => sites.flatMap((site) => site.flows)

const listedPostings = (site: SiteConfig) => site.postings.map((id) => {
  const posting = postingsById[id]
  if (!posting) throw new Error(`site ${site.id} lists unknown posting ${id}`)
  return posting
})

function displayTexts(): string[] {
  const flowTexts = flowsOf(SITES).flatMap((flow) => flow.steps.flatMap((step) => [
    step.title, ...(step.confirm ? [step.confirm] : []), ...(step.fields ?? []).map((field) => field.label),
  ]))
  const popupTexts = SITES.flatMap((site) => site.board?.popups ?? []).flatMap((popup) => [popup.title, popup.dismissLabel])
  return [...SITES.flatMap((site) => [site.name, site.tagline]), ...flowTexts, ...popupTexts, ...POSTINGS.map((p) => p.title)]
}

const capitalizesEveryWord = (text: string) => text.split(/\s+/).every((word) => {
  const letter = word.match(/[a-z]/i)?.[0]
  return letter === undefined || letter === letter.toUpperCase()
})

describe('site registry', () => {
  test('every site config passes validateSite', () => {
    for (const site of SITES) {
      expect({ id: site.id, result: validateSite(site, postingsById, siteKinds) }).toEqual({
        id: site.id, result: { ok: true, site },
      })
    }
  })

  test('has 15 sites: 7 boards and 8 ATS', () => {
    expect(SITES).toHaveLength(15)
    expect(SITES.filter((site) => site.kind === 'board')).toHaveLength(7)
    expect(SITES.filter((site) => site.kind === 'ats')).toHaveLength(8)
  })

  test('site ids, site names and posting ids are unique', () => {
    expect(new Set(SITES.map((site) => site.id)).size).toBe(SITES.length)
    expect(new Set(SITES.map((site) => site.name)).size).toBe(SITES.length)
    expect(new Set(POSTINGS.map((posting) => posting.id)).size).toBe(POSTINGS.length)
    expect(Object.keys(siteById)).toEqual(SITES.map((site) => site.id))
  })

  test('every site lists at least 4 postings and every posting is listed somewhere', () => {
    for (const site of SITES) expect({ site: site.id, enough: site.postings.length >= 4 }).toEqual({ site: site.id, enough: true })
    const listed = new Set(SITES.flatMap((site) => site.postings))
    expect(POSTINGS.filter((posting) => !listed.has(posting.id)).map((posting) => posting.id)).toEqual([])
  })
})

describe('apply routing', () => {
  test('every external posting is listed by its target ATS', () => {
    for (const posting of POSTINGS) {
      if (posting.apply.mode !== 'external') continue
      const target = siteById[posting.apply.siteId]
      expect({ posting: posting.id, kind: target?.kind, listed: target?.postings.includes(posting.id) })
        .toEqual({ posting: posting.id, kind: 'ats', listed: true })
    }
  })

  test('flowForPosting resolves a flow for every posting a site lists, on the site that takes the application', () => {
    for (const site of SITES) {
      for (const posting of listedPostings(site).filter((listed) => listed.apply.mode !== 'unavailable')) {
        const applyingSite = posting.apply.mode === 'external' ? siteById[posting.apply.siteId] : site
        if (!applyingSite) throw new Error(`posting ${posting.id} applies on an unknown site`)
        expect({ site: site.id, posting: posting.id, resolved: flowForPosting(applyingSite, posting) !== undefined })
          .toEqual({ site: site.id, posting: posting.id, resolved: true })
      }
    }
  })

  test('flowForPosting returns the named flow, the ATS first flow, or nothing for a board linking out', () => {
    const guildhall = siteById.guildhall!
    const onepage = siteById.onepage!
    expect(flowForPosting(guildhall, postingsById['gld-1']!)?.id).toBe('easy-app')
    expect(flowForPosting(onepage, postingsById['onp-1']!)).toBe(onepage.flows[0])
    expect(flowForPosting(guildhall, postingsById['frm-1']!)).toBeUndefined()
    expect(flowForPosting(onepage, postingsById['gld-1']!)).toBeUndefined()
  })

  test('the reviews board and the feed board send every apply out, except an unavailable posting', () => {
    for (const id of ['officevoices', 'matchstream']) {
      const site = siteById[id]!
      const modes = new Set(listedPostings(site).map((posting) => posting.apply.mode))
      expect(modes.has('flow') || modes.has('one-click')).toBe(false)
    }
  })

  test('the feed board lists an unavailable posting that no site resolves a flow for', () => {
    const unavailable = POSTINGS.filter((posting) => posting.apply.mode === 'unavailable')
    expect(unavailable.map((posting) => posting.id)).toEqual(['mst-1'])
    expect(siteById.matchstream?.postings).toContain('mst-1')
    expect(SITES.filter((site) => flowForPosting(site, unavailable[0]!) !== undefined)).toEqual([])
  })

  test('employer-scoped ATS sites have at least 2 employers covering every listed company', () => {
    const employerSites = SITES.filter((site) => site.flows.some((flow) => flow.accountScope === 'employer'))
    expect(employerSites.map((site) => site.id)).toEqual(['stepwise'])
    for (const site of employerSites) {
      const names = new Set((site.employers ?? []).map((employer) => employer.name))
      expect(names.size).toBeGreaterThanOrEqual(2)
      expect(listedPostings(site).filter((posting) => !names.has(posting.company))).toEqual([])
    }
  })
})

describe('flows', () => {
  test('each gate kind appears in some flow', () => {
    const gates = new Set(flowsOf(SITES).flatMap((flow) => flow.steps.map((step) => step.gate)))
    for (const gate of GATE_KINDS) expect({ gate, used: gates.has(gate) }).toEqual({ gate, used: true })
  })

  test('every review step has a confirm label', () => {
    const reviews = flowsOf(SITES).flatMap((flow) => flow.steps.filter((step) => step.kind === 'review'))
    expect(reviews.filter((step) => !step.confirm)).toEqual([])
  })

  test('the named flow shapes are present', () => {
    expect(siteById.officevoices?.board?.signIn).toBe('to-view')
    expect(new Set(siteById.officevoices?.board?.popups.map((popup) => popup.trigger))).toEqual(new Set(['on-load', 'on-scroll']))
    expect(siteById.matchstream?.board?.layout).toBe('feed')
    expect(siteById.snapapply?.flows[0]?.steps.map((step) => step.kind)).toEqual(['review'])
    expect(siteById.guildhall?.board?.signIn).toBe('to-apply')
    expect(siteById.campusquad?.board?.signIn).toBe('to-search')
    expect(siteById.oldmill?.flows[0]?.sessionTimeoutMinutes).toBeGreaterThan(0)
    expect(siteById.stepwise?.flows[0]?.steps.slice(0, 3).map((step) => step.gate))
      .toEqual(['create-account', 'email-code', 'set-password'])
    for (const id of ['stepwise', 'parsehire', 'profilefirst']) {
      expect(siteById[id]?.flows[0]?.steps.some((step) => step.parsesResume)).toBe(true)
    }
  })
})

describe('fictional content', () => {
  test('no real job-site or ATS brand name appears in any config, posting, employer or applicant value', () => {
    const corpus = JSON.stringify([SITES, POSTINGS, STEPWISE_EMPLOYERS, Object.values(APPLICANT), RESUME_PARSE, TEST_ACCOUNT])
    const found = DENIED_BRAND_NAMES.filter((brand) => new RegExp(`\\b${brand}\\b`, 'i').test(corpus))
    expect(found).toEqual([])
  })

  test('the applicant and test account use reserved example domains and a 555-01xx phone number', () => {
    for (const value of [APPLICANT.email, APPLICANT.linkedinUrl, APPLICANT.portfolioUrl, TEST_ACCOUNT.email]) {
      expect({ value, reserved: EXAMPLE_DOMAIN.test(value) }).toEqual({ value, reserved: true })
    }
    expect(APPLICANT.phone).toMatch(/555-01\d\d$/)
    expect(RESUME_PARSE.email).toBe(APPLICANT.email)
  })

  test('names, titles and labels Capitalize Every Word', () => {
    expect(displayTexts().filter((text) => !capitalizesEveryWord(text))).toEqual([])
  })
})
