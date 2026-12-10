import { describe, expect, test } from 'bun:test'
import { hashFor, landingRoute, needsWelcome, profileSection, routeFromHash, viewFromHash } from '../web/src/lib/routing'
import type { ProfileFields, ProfileView } from '../web/src/lib/types'

const profileWith = (fields: ProfileFields): ProfileView => ({
  fields,
  missing_fields: [],
  revision: 'r1',
})

const blank = profileWith({ name: '', target_titles: [] })
const named = profileWith({ name: '<your name>', target_titles: [] })
const targeted = profileWith({ name: '', target_titles: ['Software Engineer'] })

describe('needsWelcome', () => {
  test('a blank profile needs welcome', () => {
    expect(needsWelcome(blank)).toBe(true)
    expect(needsWelcome(profileWith({}))).toBe(true)
  })

  test('a name or a target title is enough', () => {
    expect(needsWelcome(named)).toBe(false)
    expect(needsWelcome(targeted)).toBe(false)
  })
})

describe('viewFromHash', () => {
  test('known views pass, anything else falls back to applications', () => {
    expect(viewFromHash('#settings')).toBe('settings')
    expect(viewFromHash('')).toBe('applications')
    expect(viewFromHash('#nowhere')).toBe('applications')
  })
})

describe('routeFromHash', () => {
  test('#profile/<slug> carries the section', () => {
    expect(routeFromHash('#profile/experience')).toEqual({ view: 'profile', section: 'experience' })
    expect(routeFromHash('#profile')).toEqual({ view: 'profile', section: null })
    expect(routeFromHash('#profile/')).toEqual({ view: 'profile', section: null })
  })

  test('only CVs, Network, Profile and Settings have sections', () => {
    expect(routeFromHash('#settings/applications')).toEqual({ view: 'settings', section: 'applications' })
    expect(routeFromHash('#cvs/skills')).toEqual({ view: 'cvs', section: 'skills' })
    expect(routeFromHash('#cvs')).toEqual({ view: 'cvs', section: null })
    expect(routeFromHash('#network/12')).toEqual({ view: 'network', section: '12' })
    expect(routeFromHash('#network')).toEqual({ view: 'network', section: null })
    expect(routeFromHash('#jobs/experience')).toEqual({ view: 'jobs', section: null })
  })

  test('the old settings tabs open the tab that holds their groups now', () => {
    const opened = (hash: string) => routeFromHash(hash).section
    expect(['#settings/applying', '#settings/form', '#settings/email', '#settings/find', '#settings/cv'].map(opened))
      .toEqual(['applications', 'applications', 'applications', 'jobs', 'cvs'])
    expect(hashFor(routeFromHash('#settings/find'))).toBe('#settings/jobs')
    expect(routeFromHash('#settings/general')).toEqual({ view: 'settings', section: 'general' })
  })

  test('#facts, #skills and the old Profile sections redirect to the CVs page tabs', () => {
    expect(routeFromHash('#facts')).toEqual({ view: 'cvs', section: 'facts' })
    expect(routeFromHash('#skills')).toEqual({ view: 'cvs', section: 'skills' })
    expect(hashFor(routeFromHash('#profile/facts'))).toBe('#cvs/facts')
    expect(hashFor(routeFromHash('#profile/skills'))).toBe('#cvs/skills')
    expect(hashFor(routeFromHash('#profile/facts?drafts=7'))).toBe('#cvs/facts?drafts=7')
    expect(routeFromHash('#profile/contact')).toEqual({ view: 'profile', section: 'contact' })
  })

  test('a section may carry a query, which hashFor keeps', () => {
    expect(routeFromHash('#cvs/facts?drafts=7')).toEqual({ view: 'cvs', section: 'facts', query: 'drafts=7' })
    expect(hashFor(routeFromHash('#cvs/facts?drafts=7'))).toBe('#cvs/facts?drafts=7')
    expect(routeFromHash('#cvs/facts?')).toEqual({ view: 'cvs', section: 'facts' })
    expect(routeFromHash('#jobs?drafts=7')).toEqual({ view: 'jobs', section: null })
    expect(hashFor({ view: 'jobs', section: null, query: 'drafts=7' })).toBe('#jobs')
  })

  test('hashFor round-trips', () => {
    for (const hash of ['#applications', '#network', '#network/3', '#cvs', '#cvs/facts', '#cvs/skills', '#profile', '#profile/cv-files', '#settings', '#welcome']) {
      expect(hashFor(routeFromHash(hash))).toBe(hash)
    }
  })
})

describe('profileSection', () => {
  const slugs = ['contact', 'eligibility', 'experience', 'facts']

  test('a known slug is kept', () => {
    expect(profileSection('experience', slugs)).toBe('experience')
  })

  test('a missing or unknown slug falls back to the first section', () => {
    expect(profileSection(null, slugs)).toBe('contact')
    expect(profileSection('nowhere', slugs)).toBe('contact')
  })
})

describe('landingRoute', () => {
  test('a blank profile opens welcome from any hash', () => {
    for (const hash of ['', '#applications', '#profile', '#facts', '#settings', '#nowhere']) {
      expect(landingRoute(hash, blank).view).toBe('welcome')
    }
  })

  test('a #welcome load stays on welcome whatever the profile', () => {
    expect(landingRoute('#welcome', blank).view).toBe('welcome')
    expect(landingRoute('#welcome', named).view).toBe('welcome')
  })

  test('a filled profile never redirects', () => {
    expect(landingRoute('', named).view).toBe('applications')
    expect(landingRoute('#profile', named).view).toBe('profile')
    expect(landingRoute('#settings', targeted).view).toBe('settings')
    expect(hashFor(landingRoute('#profile/experience', named))).toBe('#profile/experience')
  })

  test('a #facts or #profile/skills load lands on the CVs page tab', () => {
    expect(hashFor(landingRoute('#facts', targeted))).toBe('#cvs/facts')
    expect(hashFor(landingRoute('#profile/skills', targeted))).toBe('#cvs/skills')
  })

  test('a failed profile load keeps the requested view', () => {
    expect(landingRoute('#settings', undefined).view).toBe('settings')
  })
})
