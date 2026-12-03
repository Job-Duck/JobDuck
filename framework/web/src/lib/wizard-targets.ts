import type { ProfileFields } from './types'

export interface Targets {
  target_titles: string[]
  locations: string[]
  seniority: string[]
  pay_floor?: number
}

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])

export const targetsOf = (fields: ProfileFields): Targets => ({
  target_titles: list(fields.target_titles),
  locations: list(fields.locations),
  seniority: list(fields.seniority),
  pay_floor: typeof fields.pay_floor === 'number' && Number.isFinite(fields.pay_floor) ? fields.pay_floor : undefined,
})

export function targetChanges({ pay_floor, ...rest }: Targets): ProfileFields {
  return pay_floor === undefined ? { ...rest } : { ...rest, pay_floor }
}
