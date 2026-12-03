import { Badge } from '@/components/ui/badge'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import { api } from '../api'
import { Link } from '../components/link'
import { paths } from '../router'
import type { SiteSummary } from '../types'
import { useResource } from '../use-resource'

const KIND_LABELS: Record<SiteSummary['kind'], string> = { board: 'Job Board', ats: 'Applicant Tracking System' }

export function SitesPage() {
  const { resource, reload } = useResource(api.sites)
  return (
    <main className="mx-auto w-full max-w-5xl space-y-6 px-4 py-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">Test Job Sites</h1>
        <p className="text-sm text-muted-foreground">Fictional job boards and applicant tracking systems for local testing.</p>
      </header>
      {resource.status === 'loading' && <LoadSkeleton />}
      {resource.status === 'error' && <LoadError message={resource.message} onRetry={reload} />}
      {resource.status === 'ready' && (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {resource.data.sites.map((site) => (
            <li key={site.id}>
              <Card className="h-full">
                <CardHeader>
                  <CardTitle>
                    <h2><Link href={paths.board(site.id)} className="hover:underline">{site.name}</Link></h2>
                  </CardTitle>
                  <CardDescription>{site.tagline}</CardDescription>
                  <Badge variant="secondary" className="w-fit">{KIND_LABELS[site.kind]}</Badge>
                </CardHeader>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
