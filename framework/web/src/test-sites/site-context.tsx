import { createContext, useContext } from 'react'
import type { SiteView } from './types'

export interface SiteContextValue {
  site: SiteView
  reloadSite: () => void
}

export const SiteContext = createContext<SiteContextValue | null>(null)

export function useSite(): SiteContextValue {
  const value = useContext(SiteContext)
  if (!value) throw new Error('useSite must be used inside a site page')
  return value
}
