import {
  CV_PAGE_LIMITS, CV_SECTIONS, type CvSection, type CvSectionOrderMode, DEFAULT_CV_SECTION_ORDER, isCvSectionOrder,
} from '../../../src/engine/permissions/modes'
import type { Choice } from './forms'

export interface OrderRule {
  title_keywords: string[]
  order: CvSection[]
}

export const SECTION_LABELS: Readonly<Record<CvSection, string>> = {
  summary: 'Summary',
  experience: 'Experience',
  education: 'Education',
  skills: 'Skills',
  projects: 'Projects',
}

export const ORDER_MODE_CHOICES = [
  ['agent', 'Let the Agent Decide'],
  ['rules', 'Use My Rules'],
] as const satisfies readonly (readonly [CvSectionOrderMode, string])[]

export const PAGE_CHOICES: readonly Choice[] = CV_PAGE_LIMITS.map((pages) => [String(pages), pages === 1 ? '1 Page' : `${pages} Pages`])

const isSection = (value: unknown): value is CvSection => (CV_SECTIONS as readonly unknown[]).includes(value)

export const orderModeOf = (value: unknown): CvSectionOrderMode => (value === 'rules' ? 'rules' : 'agent')

export function sectionOrderOf(value: unknown): CvSection[] {
  return Array.isArray(value) && value.every(isSection) && isCvSectionOrder(value) ? [...value] : [...DEFAULT_CV_SECTION_ORDER]
}

export function orderRulesOf(value: unknown): OrderRule[] {
  if (!Array.isArray(value)) return []
  return value.map((rule: Partial<Record<keyof OrderRule, unknown>>) => ({
    title_keywords: Array.isArray(rule?.title_keywords) ? rule.title_keywords.filter((k): k is string => typeof k === 'string') : [],
    order: sectionOrderOf(rule?.order),
  }))
}

export const newOrderRule = (): OrderRule => ({ title_keywords: [], order: [...DEFAULT_CV_SECTION_ORDER] })

/** Moves the section at `index` by `offset` places; a move past either end leaves the order as it is. */
export function moveSection(order: readonly CvSection[], index: number, offset: number): CvSection[] {
  const target = index + offset
  if (index < 0 || index >= order.length || target < 0 || target >= order.length) return [...order]
  const next = [...order]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved!)
  return next
}

export const keywordsFromText = (text: string): string[] => text.split(',').map((word) => word.trim()).filter(Boolean)
export const keywordsText = (keywords: readonly string[]): string => keywords.join(', ')
