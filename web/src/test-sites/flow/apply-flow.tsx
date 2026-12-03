import { useCallback } from 'react'
import { HTTP_CONFLICT, api } from '../api'
import { ResourceView } from '../components/resource-view'
import { SignInForm } from '../components/sign-in-form'
import { useSite } from '../site-context'
import type { StartChoice } from '../types'
import { useResource } from '../use-resource'
import { FlowRunner } from './flow-runner'
import { AlreadyAppliedPage } from './outcome-pages'

interface ApplyFlowProps {
  postingId: string
  choice?: StartChoice
}

export function ApplyFlow({ postingId, choice }: ApplyFlowProps) {
  const { site } = useSite()
  const employerId = choice?.employerId
  const flowId = choice?.flowId
  const start = useCallback(
    () => api.startApplication(site.id, postingId, {
      ...(employerId === undefined ? {} : { employerId }),
      ...(flowId === undefined ? {} : { flowId }),
    }),
    [site.id, postingId, employerId, flowId],
  )
  const { resource, reload } = useResource(start)

  return (
    <ResourceView
      resource={resource}
      onRetry={reload}
      signIn={<SignInForm onSignedIn={reload} />}
      failure={(status) => (status === HTTP_CONFLICT ? <AlreadyAppliedPage /> : null)}
    >
      {(view) => <FlowRunner key={view.state.id} siteId={site.id} initial={view} onRestart={reload} />}
    </ResourceView>
  )
}
