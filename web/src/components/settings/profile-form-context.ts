import { createContext, useContext } from 'react'
import type { DocForm } from '@/hooks/use-doc-form'
import type { ProfileView } from '@/lib/types'

/** The one profile form the Profile page and the Settings page and sheets edit, so a save in one shows in the others. */
export const ProfileFormContext = createContext<DocForm<ProfileView> | null>(null)

export function useProfileForm(): DocForm<ProfileView> {
  const form = useContext(ProfileFormContext)
  if (!form) throw new Error('useProfileForm needs a ProfileFormContext provider')
  return form
}
