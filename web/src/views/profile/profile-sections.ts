import { FIELD_GROUP, type FieldGroup, type MissingField } from '../../../../src/engine/profile/profile-fields'
import { fieldId, PROFILE_GROUPS, type Group } from '../../lib/forms'
import { hashFor } from '../../lib/routing'

export interface SectionItem {
  slug: string
  label: string
  group: Group
}

export interface SectionGroup {
  label: string
  items: SectionItem[]
}

const NAV_PERSONAL = 'Personal'
const NAV_BACKGROUND = 'Background'
const NAV_DOCUMENTS = 'Documents'
const NAV_ORDER = [NAV_PERSONAL, NAV_BACKGROUND, NAV_DOCUMENTS] as const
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

export const PROFILE_FORM_NAME = 'profile'

const fieldItems: SectionItem[] = PROFILE_GROUPS.map((group) => ({
  slug: PLACEMENT[group.title as FieldGroup].slug,
  label: group.title,
  group,
}))

const navOf = (item: SectionItem): NavLabel => PLACEMENT[item.group.title as FieldGroup].nav

export const PROFILE_SECTIONS: SectionGroup[] = NAV_ORDER.map((label) => ({
  label,
  items: fieldItems.filter((item) => navOf(item) === label),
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
    const item = fieldItems.find((entry) => entry.group.fields.some((field) => field.key === key))
    const field = item?.group.fields.find((entry) => entry.key === key)
    return item && field
      ? { key, label, href: hashFor({ view: 'profile', section: item.slug }), section: item.slug, focusId: fieldId(PROFILE_FORM_NAME, field) }
      : { key, label, href: hashFor({ view: 'settings', section: null }), section: null, focusId: null }
  })
}
