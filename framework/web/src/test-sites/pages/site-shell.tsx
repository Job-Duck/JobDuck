import { type ReactNode, useCallback, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { HTTP_NOT_FOUND, api } from '../api'
import { Link } from '../components/link'
import { ResourceView } from '../components/resource-view'
import { StopPage } from '../components/stop-page'
import { paths } from '../router'
import { SiteContext } from '../site-context'
import type { SiteView } from '../types'
import { useResource } from '../use-resource'

function SiteHeader({ site, onSignedOut }: { site: SiteView; onSignedOut: () => void }) {
  const [busy, setBusy] = useState(false)
  const signOut = async () => {
    setBusy(true)
    try {
      await api.signOut(site.id)
      onSignedOut()
    } finally {
      setBusy(false)
    }
  }
  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4">
        <div className="space-y-0.5">
          <p className="text-lg font-semibold"><Link href={paths.board(site.id)}>{site.name}</Link></p>
          <p className="text-sm text-muted-foreground">{site.tagline}</p>
        </div>
        <nav aria-label="Site" className="flex items-center gap-3 text-sm">
          <Link href={paths.sites()} className="text-muted-foreground hover:underline">All Test Sites</Link>
          {site.signedIn && (
            <>
              <span className="text-muted-foreground">Signed In As {site.email}</span>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={signOut}>Sign Out</Button>
            </>
          )}
        </nav>
      </div>
    </header>
  )
}

export function NotFound({ description }: { description: string }) {
  return (
    <main className="px-4 py-8">
      <StopPage title="Page Not Found" description={description}>
        <Link href={paths.sites()} className="text-sm hover:underline">See All Test Sites</Link>
      </StopPage>
    </main>
  )
}

function SiteLoaded({ site, reloadSite, children }: { site: SiteView; reloadSite: () => void; children: ReactNode }) {
  const context = useMemo(() => ({ site, reloadSite }), [site, reloadSite])
  const [signOuts, setSignOuts] = useState(0)
  const signedOut = () => {
    setSignOuts((count) => count + 1)
    reloadSite()
  }
  return (
    <SiteContext value={context}>
      <SiteHeader site={site} onSignedOut={signedOut} />
      <main key={signOuts} className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8">{children}</main>
    </SiteContext>
  )
}

export function SiteShell({ siteId, children }: { siteId: string; children: ReactNode }) {
  const load = useCallback(() => api.site(siteId), [siteId])
  const { resource, reload } = useResource(load)
  return (
    <ResourceView
      resource={resource}
      onRetry={reload}
      signIn={null}
      failure={(status, message) => (status === HTTP_NOT_FOUND ? <NotFound description={message} /> : null)}
    >
      {(site) => <SiteLoaded site={site} reloadSite={reload}>{children}</SiteLoaded>}
    </ResourceView>
  )
}
