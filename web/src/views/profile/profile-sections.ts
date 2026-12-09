import { FIELD_GROUP, type FieldGroup, type MissingField } from '../../../../src/engine/profile/profile-fields'
import { fieldId, PROFILE_GROUPS, type Group } from '../../lib/forms'
import { hashFor } from '../../lib/routing'

export type SectionBody =
  | { kind: 'fields'; group: Group }
  | { kind: 'facts' }
  | { kind: 'skills' }

export interface SectionItem {
  slug: string
  label: string
  body: SectionBody
}

export interface SectionGroup {
  label: string
  items: SectionItem[]
}

const NAV_PERSONAL = 'Personal'
const NAV_BACKGROUND = 'Background'
const NAV_EXPERIENCE = 'Experience'
const NAV_DOCUMENTS = 'Documents'
const NAV_ORDER = [NAV_PERSONAL, NAV_BACKGROUND, NAV_EXPERIENCE, NAV_DOCUMENTS] as const
type NavLabel = (typeof NAV_ORDER)[number]

const PLACEMENT: Readonly<Record<FieldGroup, { nav: NavLabel; slug: string }>> = {
  [FIELD_GROUP.contact]: { nav: NAV_PERSONAL, slug: 'contact' },
  [FIELD_GROUP.eligibility]: { nav: NAV_PERSONAL, slug: 'eligibility' },
  [FIELD_GROUP.search]: { nav: NAV_PERSONAL, slug: 'targets' },
  [FIELD_GROUP.background]: { nav: NAV_BACKGROUND, slug: 'background' },
  [FIELD_GROUP.writing]: { nav: NAV_BACKGROUND, slug: 'writing' },
  [FIELD_GROUP.cvFiles]: { nav: NAV_DOCUMENTS, slug: 'cv-files' },
  [FIELD_GROUP.applications]: { nav: NAV_DOCUMENTS, slug: 'applications' },
}

export const FACTS_SLUG = 'facts'
export const SKILLS_SLUG = 'skills'
export const PROFILE_FORM_NAME = 'profile'

const fieldItems: SectionItem[] = PROFILE_GROUPS.map((group) => ({
  slug: PLACEMENT[group.title as FieldGroup].slug,
  label: group.title,
  body: { kind: 'fields', group },
}))

const factsItem: SectionItem = { slug: FACTS_SLUG, label: 'Experience Facts', body: { kind: 'facts' } }
const skillsItem: SectionItem = { slug: SKILLS_SLUG, label: 'Skills', body: { kind: 'skills' } }

const navOf = (item: SectionItem): NavLabel =>
  item.body.kind === 'fields' ? PLACEMENT[item.body.group.title as FieldGroup].nav : NAV_EXPERIENCE

export const PROFILE_SECTIONS: SectionGroup[] = NAV_ORDER.map((label) => ({
  label,
  items: [...fieldItems, factsItem, skillsItem].filter((item) => navOf(item) === label),
})).filter((group) => group.items.length > 0)

export interface NeededLink {
  key: string
  label: string
  href: string
  section: string | null
  focusId: string | null
}

export function neededLinks(missing: readonly MissingField[]): NeededLink[] {
  return missing.map(({ key, label }) => {
    const item = fieldItems.find((entry) => entry.body.kind === 'fields' && entry.body.group.fields.some((field) => field.key === key))
    const field = item?.body.kind === 'fields' ? item.body.group.fields.find((entry) => entry.key === key) : undefined
    return item && field
      ? { key, label, href: hashFor({ view: 'profile', section: item.slug }), section: item.slug, focusId: fieldId(PROFILE_FORM_NAME, field) }
      : { key, label, href: hashFor({ view: 'settings', section: null }), section: null, focusId: null }
  })
}
