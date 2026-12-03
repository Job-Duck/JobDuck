import { useEffect } from 'react'

export function useRefreshOnActive(refresh: () => Promise<void>, active: boolean) {
  useEffect(() => {
    if (active) void refresh()
  }, [active, refresh])
}
