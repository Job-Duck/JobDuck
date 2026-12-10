import { ExternalLinkIcon } from 'lucide-react'
import { safeUrl } from '@/lib/format'
import { submissionRows } from '@/lib/submission'
import type { ApplicationRow } from '@/lib/types'

export function SubmissionFields({ app }: { app: ApplicationRow }) {
  return (
    <section className="space-y-2" aria-labelledby="f-submission">
      <h3 id="f-submission" className="text-sm font-medium">Submission</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {submissionRows(app).map(({ label, value, link }) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">
              {value === null && <span className="text-muted-foreground">—</span>}
              {value !== null && link && safeUrl(value) && (
                <a
                  href={value}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex max-w-full items-center gap-1 text-primary underline-offset-4 hover:underline"
                >
                  <span className="truncate">{value}</span>
                  <ExternalLinkIcon className="size-3.5 shrink-0" aria-hidden="true" />
                </a>
              )}
              {value !== null && !(link && safeUrl(value)) && value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
