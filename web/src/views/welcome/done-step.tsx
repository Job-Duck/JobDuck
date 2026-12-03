import { ArrowRightIcon, BotIcon, ShieldCheckIcon } from 'lucide-react'
import { SectionCard } from '@/components/composed/section-card'
import { Button } from '@/components/ui/button'
import { go } from '@/hooks/use-hash-route'
import type { InboxUpload } from '@/lib/types'
import { cn } from '@/lib/utils'
import { STILL_NEEDED, type DoneSummary } from '@/lib/wizard-done'
import { StepIntro, stepMotion } from '@/views/welcome/step-parts'

export function DoneStep({ uploaded, summary }: { uploaded: InboxUpload | null; summary: DoneSummary }) {
  return (
    <div className={cn('flex flex-col items-center gap-8', stepMotion)}>
      <StepIntro className="space-y-3" title={summary.title}>{summary.body}</StepIntro>
      <SectionCard
        className="w-full"
        title={<span className="flex items-center gap-2"><BotIcon className="size-4" aria-hidden="true" />{summary.next.title}</span>}
        description={summary.next.body}
      >
        {uploaded && <span className="sr-only">Uploaded {uploaded.name}</span>}
      </SectionCard>
      {summary.missing.length > 0 && (
        <SectionCard
          className="w-full"
          title={STILL_NEEDED}
          description="Job Duck needs these before it can find or apply for you. Add them in Profile."
        >
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {summary.missing.map((label) => <li key={label}>{label}</li>)}
          </ul>
        </SectionCard>
      )}
      <div className="w-full space-y-4">
        <Button type="button" size="lg" className="w-full" onClick={() => go('applications')}>
          Open Applications <ArrowRightIcon data-icon="inline-end" />
        </Button>
        <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <ShieldCheckIcon className="size-3.5" aria-hidden="true" />
          <span>Saved in your Job Duck workspace. No account, no telemetry.</span>
        </div>
      </div>
    </div>
  )
}
