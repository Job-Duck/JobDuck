import { ApplyPage } from './pages/apply-page'
import { BoardPage } from './pages/board-page'
import { PostingPage } from './pages/posting-page'
import { NotFound, SiteShell } from './pages/site-shell'
import { SitesPage } from './pages/sites-page'
import { parseRoute, useLocation } from './router'

export function App() {
  const location = useLocation()
  const route = parseRoute(location.pathname)
  switch (route.page) {
    case 'sites':
      return <SitesPage />
    case 'not-found':
      return <NotFound description={`Nothing lives at ${location.pathname}.`} />
    case 'board':
      return <SiteShell key={route.siteId} siteId={route.siteId}><BoardPage /></SiteShell>
    case 'posting':
      return (
        <SiteShell key={route.siteId} siteId={route.siteId}>
          <PostingPage key={route.postingId} postingId={route.postingId} />
        </SiteShell>
      )
    case 'apply':
      return (
        <SiteShell key={route.siteId} siteId={route.siteId}>
          <ApplyPage key={route.postingId} postingId={route.postingId} />
        </SiteShell>
      )
  }
}
