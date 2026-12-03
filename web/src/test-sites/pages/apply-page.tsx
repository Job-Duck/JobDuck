import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ChoiceRadios } from '../components/choices'
import { Link } from '../components/link'
import { ResourceView } from '../components/resource-view'
import { SignInForm } from '../components/sign-in-form'
import { StopPage } from '../components/stop-page'
import { ApplyFlow } from '../flow/apply-flow'
import { paths } from '../router'
import { useSite } from '../site-context'
import type { SiteView, StartChoice } from '../types'
import { postingNotFound, usePostingDetail } from './posting-page'

const titleCase = (id: string) =>
  id.split(/[-_\s]+/).filter(Boolean).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')

const needsChoice = (site: SiteView) => (site.employers?.length ?? 0) > 0 || site.flows.length > 1

function StartChoices({ site, onStart }: { site: SiteView; onStart: (choice: StartChoice) => void }) {
  const employers = site.employers ?? []
  const defaultFlowId = site.flows[0]?.id ?? ''
  const [employerId, setEmployerId] = useState('')
  const [flowId, setFlowId] = useState(defaultFlowId)
  const ready = employers.length === 0 || employerId !== ''

  const submit = (event: FormEvent) => {
    event.preventDefault()
    onStart({
      ...(employerId ? { employerId } : {}),
      ...(flowId && flowId !== defaultFlowId ? { flowId } : {}),
    })
  }

  return (
    <StopPage title="Start Your Application" description="Choose how you want to apply.">
      <form className="space-y-5" onSubmit={submit} aria-label="Start Your Application">
        {employers.length > 0 && (
          <div className="space-y-2">
            <p id="employer-label" className="text-sm font-medium">Employer</p>
            <ChoiceRadios
              id="employer" labelledBy="employer-label" value={employerId} onChange={setEmployerId}
              options={employers.map((employer) => ({ value: employer.id, label: employer.name }))}
            />
          </div>
        )}
        {site.flows.length > 1 && (
          <div className="space-y-2">
            <p id="flow-label" className="text-sm font-medium">Application Type</p>
            <ChoiceRadios
              id="flow" labelledBy="flow-label" value={flowId} onChange={setFlowId}
              options={site.flows.map((flow) => ({ value: flow.id, label: titleCase(flow.id) }))}
            />
          </div>
        )}
        <Button type="submit" disabled={!ready}>Start Application</Button>
      </form>
    </StopPage>
  )
}

function ApplySteps({ postingId }: { postingId: string }) {
  const { site } = useSite()
  const [choice, setChoice] = useState<StartChoice>()
  if (needsChoice(site) && !choice) return <StartChoices site={site} onStart={setChoice} />
  return <ApplyFlow postingId={postingId} {...(choice ? { choice } : {})} />
}

export function ApplyPage({ postingId }: { postingId: string }) {
  const { site } = useSite()
  const { resource, reload } = usePostingDetail(postingId)
  return (
    <ResourceView resource={resource} onRetry={reload} signIn={<SignInForm onSignedIn={reload} />} failure={postingNotFound}>
      {({ posting }) => (
        <div className="space-y-6">
          <header className="space-y-1">
            <p className="text-sm text-muted-foreground">
              <Link href={paths.posting(site.id, posting.id)} className="hover:underline">Back To Job Details</Link>
            </p>
            <h1 className="text-2xl font-semibold">Apply To {posting.title}</h1>
            <p className="text-sm text-muted-foreground">{posting.company} · {posting.location}</p>
          </header>
          {site.flows.length === 0
            ? <StopPage title="Applications Are Closed" description={`${site.name} takes no applications here.`} />
            : <ApplySteps postingId={posting.id} />}
        </div>
      )}
    </ResourceView>
  )
}
