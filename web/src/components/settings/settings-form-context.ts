import { createContext, useContext } from 'react'
import type { DocForm } from '@/hooks/use-doc-form'
import type { SettingsFileView } from '@/lib/types'

/** The one settings form the Settings page and every page's Settings sheet edit, so a save in one shows in the other. */
export const SettingsFormContext = createContext<DocForm<SettingsFileView> | null>(null)

export function useSettingsForm(): DocForm<SettingsFileView> {
  const form = useContext(SettingsFormContext)
  if (!form) throw new Error('useSettingsForm needs a SettingsFormContext provider')
  return form
}
