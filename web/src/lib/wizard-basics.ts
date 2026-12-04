import {
  fieldValue, isAnswered, isAskedAtSetup, isRequired, PROFILE_FIELDS,
  type FieldSpec, type FieldStore, type FieldStores,
} from '../../../src/engine/profile/profile-fields'
import { clone, setPath } from './paths'
import type { Permissions, PermissionsView, ProfileView } from './types'

const FIELDS: readonly FieldSpec[] = PROFILE_FIELDS
const PROFILE_STORE: FieldStore = 'profile'

export interface BasicsStores extends FieldStores {
  profile: Record<string, unknown>
}

export const storedValue = (stores: FieldStores, field: FieldSpec): unknown => fieldValue(stores[field.store], field.key)

export const basicsValue = (stores: FieldStores, field: FieldSpec): unknown => storedValue(stores, field) ?? field.default

export function basicsFields(initial: FieldStores, current: FieldStores): FieldSpec[] {
  return FIELDS.filter((field) =>
    (isRequired(field, current) && !isAnswered(storedValue(initial, field))) || isAskedAtSetup(field, current))
}

export function withBasic<S extends BasicsStores>(stores: S, field: FieldSpec, value: unknown): S {
  return { ...stores, [field.store]: setPath(stores[field.store], field.key, value) }
}

export function profileChanges(fields: readonly FieldSpec[], current: FieldStores): Record<string, unknown> {
  let changes: Record<string, unknown> = {}
  for (const field of fields) {
    const value = storedValue(current, field)
    if (field.store === PROFILE_STORE && isAnswered(value)) changes = setPath(changes, field.key, clone(value))
  }
  return changes
}

export interface BasicsRevisions {
  savedPermissions: Permissions
  permissionsRevision: string
  profileRevision: string
}

export const BASICS_CONFLICT_MESSAGE =
  'This changed elsewhere since you opened it, perhaps by your agent. Press Continue again to save your answers over the latest.'

export const latestRevisions = (profile: ProfileView, permissions: PermissionsView): BasicsRevisions => ({
  savedPermissions: permissions.permissions,
  permissionsRevision: permissions.revision,
  profileRevision: profile.revision,
})

export const permissionsChanged =(initial: FieldStores, current: FieldStores) =>
  JSON.stringify(initial.permissions) !== JSON.stringify(current.permissions)
