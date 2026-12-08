import { missingFields, SKILL_MODULES } from '../../../src/engine/profile/profile-fields'
import { currencyFor, targetCountries } from './locations'
import type { ProfileFields } from './types'

export interface Targets {
  target_titles: string[]
  locations: string[]
  seniority: string[]
  pay_floor?: number
  currency: string
  relocation?: string
  relocation_locations: string[]
  start_date?: string
}

const TARGET_KEYS = [
  'target_titles', 'locations', 'seniority', 'pay_floor', 'currency', 'relocation', 'relocation_locations', 'start_date',
  'countries',
] as const

const EVERY_MODULE = { modules: Object.fromEntries(SKILL_MODULES.map((module) => [module, true])) }
const RELOCATING = 'yes'

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])
const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined)

export const targetsOf = (fields: ProfileFields): Targets => ({
  target_titles: list(fields.target_titles),
  locations: list(fields.locations),
  seniority: list(fields.seniority),
  pay_floor: typeof fields.pay_floor === 'number' && Number.isFinite(fields.pay_floor) ? fields.pay_floor : undefined,
  currency: text(fields.currency) ?? '',
  relocation: text(fields.relocation),
  relocation_locations: list(fields.relocation_locations),
  start_date: text(fields.start_date),
})

export const currencyOf = (targets: Targets): string =>
  targets.currency.trim().toUpperCase() || currencyFor(targetCountries(targets.locations))

export const isRelocating = (targets: Targets) => targets.relocation === RELOCATING

export function targetChanges(targets: Targets): ProfileFields {
  const { target_titles, locations, seniority, pay_floor, relocation, start_date } = targets
  const countries = targetCountries(locations)
  return {
    target_titles,
    locations,
    seniority,
    ...(pay_floor !== undefined && { pay_floor, currency: currencyOf(targets) }),
    ...(relocation !== undefined && { relocation, relocation_locations: isRelocating(targets) ? targets.relocation_locations : [] }),
    ...(start_date !== undefined && { start_date }),
    ...(countries.length > 0 && { countries }),
  }
}

const ASKED_AS: Readonly<Record<string, string>> = { countries: 'locations' }

export function targetsMissing(stored: ProfileFields, targets: Targets): string[] {
  const keys: readonly string[] = TARGET_KEYS
  const missing = missingFields({ ...stored, ...targetChanges(targets) }, EVERY_MODULE)
    .filter((field) => keys.includes(field.key))
    .map((field) => ASKED_AS[field.key] ?? field.key)
  return [...new Set(missing)]
}
