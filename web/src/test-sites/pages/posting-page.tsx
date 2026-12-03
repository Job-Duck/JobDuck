import { useCallback } from 'react'
import { Badge } from '@/components/ui/badge'
import { HTTP_NOT_FOUND, api } from '../api'
import { PopupQueue } from '../components/popups'
import { PostingFacts } from '../components/posting-summary'
import { ResourceView } from '../components/resource-view'
import { SignInForm } from '../components/sign-in-form'
import { StopPage } from '../components/stop-page'
import { useSite } from '../site-context'
import type { PostingDetail } from '../types'
import { useResource } from '../use-resource'
import { ApplyAction } from './apply-action'

export function usePostingDetail(postingId: string) {
  const { site } = useSite()
  const load = useCallback(() => api.posting(site.id, postingId), [site.id, postingId])
  return useResource(load)
}

export const postingNotFound = (status: number | undefined, message: string) =>
  status === HTTP_NOT_FOUND ? <StopPage title="Job Not Found" description={message} /> : null

function PostingView({ detail }: { detail: PostingDetail }) {
  const { posting, applyTarget, popups } = detail
  return (
    <article className="space-y-6">
      <PopupQueue popups={popups} />
      <header className="space-y-3">
        <h1 className="text-2xl font-semibold">{posting.title}</h1>
        <PostingFacts posting={posting} />
        <ApplyAction posting={posting} target={applyTarget} />
      </header>
      <section className="space-y-2" aria-labelledby="description-heading">
        <h2 id="description-heading" className="text-lg font-semibold">About The Job</h2>
        <p className="text-sm leading-relaxed whitespace-pre-line">{posting.description}</p>
      </section>
      {posting.tags.length > 0 && (
        <section className="space-y-2" aria-labelledby="skills-heading">
          <h2 id="skills-heading" className="text-lg font-semibold">Skills</h2>
          <ul className="flex flex-wrap gap-1.5">
            {posting.tags.map((tag) => <li key={tag}><Badge variant="secondary">{tag}</Badge></li>)}
          </ul>
        </section>
      )}
    </article>
  )
}

export function PostingPage({ postingId }: { postingId: string }) {
  const { resource, reload } = usePostingDetail(postingId)
  return (
    <ResourceView resource={resource} onRetry={reload} signIn={<SignInForm onSignedIn={reload} />} failure={postingNotFound}>
      {(detail) => <PostingView detail={detail} />}
    </ResourceView>
  )
}
