import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { paths } from '../router'
import type { Posting } from '../types'
import { Link } from './link'

const formatMoney = (amount: number) => `$${amount.toLocaleString('en-US')}`

export function salaryText({ salaryMin, salaryMax }: Posting): string | undefined {
  if (salaryMin !== undefined && salaryMax !== undefined) return `${formatMoney(salaryMin)} – ${formatMoney(salaryMax)}`
  if (salaryMin !== undefined) return `From ${formatMoney(salaryMin)}`
  if (salaryMax !== undefined) return `Up To ${formatMoney(salaryMax)}`
  return undefined
}

export function postedText(daysAgo: number): string {
  if (daysAgo === 0) return 'Posted Today'
  return daysAgo === 1 ? 'Posted 1 Day Ago' : `Posted ${daysAgo} Days Ago`
}

export function PostingFacts({ posting }: { posting: Posting }) {
  const salary = salaryText(posting)
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{posting.company} · {posting.location}</p>
      <div className="flex flex-wrap gap-1.5">
        {posting.remote && <Badge variant="secondary">Remote</Badge>}
        <Badge variant="outline">{posting.employmentType}</Badge>
        <Badge variant="outline">{posting.level}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">{[salary, postedText(posting.postedDaysAgo)].filter(Boolean).join(' · ')}</p>
    </div>
  )
}

export function PostingList({ siteId, postings }: { siteId: string; postings: Posting[] }) {
  if (postings.length === 0) return <p className="text-sm text-muted-foreground">No Jobs Match Your Search.</p>
  return (
    <ul className="space-y-3">
      {postings.map((posting) => (
        <li key={posting.id}>
          <Card>
            <CardHeader>
              <CardTitle>
                <h3><Link href={paths.posting(siteId, posting.id)} className="hover:underline">{posting.title}</Link></h3>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <PostingFacts posting={posting} />
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  )
}
