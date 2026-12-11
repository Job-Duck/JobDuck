import { useCallback, useEffect, useState } from 'react'
import { useFlash } from '@/hooks/use-flash'
import { useRefreshOnActive } from '@/hooks/use-refresh-on-active'
import { type SaveResult, errorMessage, fetchJSON, isConflict } from '@/lib/api'
import { type ProfileSkill, SKILLS_PATH } from '@/lib/skills'

export interface ProfileSkills {
  skills: ProfileSkill[]
  loaded: boolean
  mutate: (call: () => Promise<unknown>, done: string) => Promise<SaveResult>
  refresh: () => Promise<void>
}

export function useProfileSkills(active: boolean): ProfileSkills {
  const flash = useFlash()
  const [skills, setSkills] = useState<ProfileSkill[]>([])
  const [loaded, setLoaded] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setSkills((await fetchJSON<{ skills: ProfileSkill[] }>(SKILLS_PATH)).skills)
      setLoaded(true)
    } catch (error) {
      flash(errorMessage(error), true)
    }
  }, [flash])

  useRefreshOnActive(refresh, active)

  useEffect(() => {
    if (!active) return
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [active, refresh])

  const mutate = useCallback(async (call: () => Promise<unknown>, done: string): Promise<SaveResult> => {
    try {
      await call()
      flash(done)
      await refresh()
      return 'saved'
    } catch (error) {
      flash(errorMessage(error), true)
      if (!isConflict(error)) return 'failed'
      await refresh()
      return 'reloaded'
    }
  }, [flash, refresh])

  return { skills, loaded, mutate, refresh }
}
