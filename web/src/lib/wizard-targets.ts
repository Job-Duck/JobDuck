import { missingFields, SKILL_MODULES } from '../../../src/engine/profile/profile-fields'
import { currencyFor, targetCountries } from './locations'
import { sameValue } from './paths'
import type { ProfileFields } from './types'

export interface Targets {
  target_titles: string[]
  locations: string[]
  seniority: string[]
  pay_floor?: number
  currency: string
}

export const TARGET_KEYS = [
  'target_titles', 'locations', 'seniority', 'pay_floor', 'currency', 'countries',
] as const

const EVERY_MODULE = { modules: Object.fromEntries(SKILL_MODULES.map((module) => [module, true])) }

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined)

export const targetsOf = (fields: ProfileFields): Targets => ({
  target_titles: list(fields.target_titles),
  locations: list(fields.locations),
  seniority: list(fields.seniority),
  pay_floor: typeof fields.pay_floor === 'number' && Number.isFinite(fields.pay_floor) ? fields.pay_floor : undefined,
  currency: text(fields.currency) ?? '',
})

export const currencyOf = (targets: Targets): string =>
  targets.currency.trim().toUpperCase() || currencyFor(targetCountries(targets.locations))

export function targetChanges(targets: Targets): ProfileFields {
  const { target_titles, locations, seniority, pay_floor } = targets
  const countries = targetCountries(locations)
  return {
    target_titles,
    locations,
    seniority,
    ...(pay_floor !== undefined && { pay_floor, currency: currencyOf(targets) }),
    ...(countries.length > 0 && { countries }),
  }
}

export const chosenCountries = (stored: ProfileFields, targets: Targets | null): string[] =>
  list({ ...stored, ...(targets && targetChanges(targets)) }.countries)

export function targetWrites(initial: Targets, current: Targets): ProfileFields {
  const before = targetChanges(initial)
  return Object.fromEntries(Object.entries(targetChanges(current)).filter(([key, value]) => !sameValue(value, before[key])))
}

const ASKED_AS: Readonly<Record<string, string>> = { countries: 'locations' }

export function targetsMissing(stored: ProfileFields, targets: Targets): string[] {
  const keys: readonly string[] = TARGET_KEYS
  const missing = missingFields({ ...stored, ...targetChanges(targets) }, EVERY_MODULE)
    .filter((field) => keys.includes(field.key))
    .map((field) => ASKED_AS[field.key] ?? field.key)
  return [...new Set(missing)]
}
