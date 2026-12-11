import { changedFields, type Draft } from './forms'
import { clone } from './paths'
import type { PermissionsView, ProfileView } from './types'

export const PROFILE_DOC = {
  url: '/api/profile',
  fromView: (view: ProfileView): Draft => clone(view.fields),
  body: (draft: Draft, original: Draft, view: ProfileView) => ({ fields: changedFields(draft, original), revision: view.revision }),
}

export const SETTINGS_DOC = {
  url: '/api/permissions',
  fromView: (view: PermissionsView): Draft => view.permissions,
  body: (draft: Draft, _original: Draft, view: PermissionsView) => ({ permissions: draft, revision: view.revision }),
}
