import { createContext, useContext } from 'react'

const NONE: ReadonlySet<string> = new Set()

/** The bullet texts a comparison marks as changed on the read-only sheet; none outside a comparison. */
export const BulletHighlightContext = createContext<ReadonlySet<string>>(NONE)

export const useBulletHighlight = () => useContext(BulletHighlightContext)
