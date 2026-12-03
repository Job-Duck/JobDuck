import { useCallback } from 'react'
import { api } from '../api'
import { LinkButton } from '../components/link'
import { PopupQueue, useHasScrolled } from '../components/popups'
import { PostingList } from '../components/posting-summary'
import { ResourceView } from '../components/resource-view'
import { type FilterValues, SearchForm } from '../components/search-form'
import { SignInForm } from '../components/sign-in-form'
import { navigate, paths, useLocation } from '../router'
import { useSite } from '../site-context'
import type { BoardSpec, SearchPage } from '../types'
import { useResource } from '../use-resource'

const PAGE_PARAM = 'page'

const CAREERS_BOARD: BoardSpec = { layout: 'search', signIn: 'none', popups: [], filters: ['keyword', 'location', 'remote'] }

function boardQueryText(board: BoardSpec, params: URLSearchParams): string {
  const query = new URLSearchParams()
  for (const key of [...board.filters, PAGE_PARAM]) {
    const value = params.get(key)
    if (value) query.set(key, value)
  }
  return query.toString()
}

function Pager({ siteId, query, result }: { siteId: string; query: URLSearchParams; result: SearchPage }) {
  const pageHref = (page: number) => {
    const next = new URLSearchParams(query)
    next.set(PAGE_PARAM, String(page))
    return paths.board(siteId, next)
  }
  if (result.pageCount <= 1) return null
  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">Page {result.page} Of {result.pageCount}</p>
      <div className="flex gap-2">
        {result.page > 1 && <LinkButton variant="outline" size="sm" href={pageHref(result.page - 1)}>Previous</LinkButton>}
        {result.page < result.pageCount && <LinkButton variant="outline" size="sm" href={pageHref(result.page + 1)}>Next</LinkButton>}
      </div>
    </nav>
  )
}

function SearchBoard({ board }: { board: BoardSpec }) {
  const location = useLocation()
  return <SearchResults board={board} queryText={boardQueryText(board, location.searchParams)} />
}

function SearchResults({ board, queryText }: { board: BoardSpec; queryText: string }) {
  const { site } = useSite()
  const query = new URLSearchParams(queryText)
  const load = useCallback(() => api.search(site.id, new URLSearchParams(queryText)), [site.id, queryText])
  const { resource, reload } = useResource(load)
  const initial: FilterValues = Object.fromEntries(board.filters.map((filter) => [filter, query.get(filter) ?? '']))

  const search = (values: FilterValues) => {
    const next = new URLSearchParams()
    for (const [filter, value] of Object.entries(values)) if (value) next.set(filter, value)
    navigate(paths.board(site.id, next))
  }

  return (
    <ResourceView resource={resource} onRetry={reload} signIn={<SignInForm onSignedIn={reload} />}>
      {(result) => (
        <div className="space-y-6">
          <SearchForm key={queryText} filters={board.filters} initial={initial} onSearch={search} />
          <section className="space-y-3" aria-labelledby="results-heading">
            <h2 id="results-heading" className="text-lg font-semibold">
              {result.total === 1 ? '1 Job Found' : `${result.total} Jobs Found`}
            </h2>
            <PostingList siteId={site.id} postings={result.results} />
            <Pager siteId={site.id} query={query} result={result} />
          </section>
        </div>
      )}
    </ResourceView>
  )
}

function FeedBoard() {
  const { site } = useSite()
  const load = useCallback(() => api.recommendations(site.id), [site.id])
  const { resource, reload } = useResource(load)
  return (
    <ResourceView resource={resource} onRetry={reload} signIn={<SignInForm onSignedIn={reload} />}>
      {(feed) => (
        <section className="space-y-3" aria-labelledby="feed-heading">
          <h2 id="feed-heading" className="text-lg font-semibold">Recommended For You</h2>
          <PostingList siteId={site.id} postings={feed.results} />
        </section>
      )}
    </ResourceView>
  )
}

export function BoardPage() {
  const { site } = useSite()
  const board = site.board ?? CAREERS_BOARD
  const scrolled = useHasScrolled(board.popups.some((popup) => popup.trigger === 'on-scroll'))
  const popups = board.popups.filter((popup) => popup.trigger === 'on-load' || (scrolled && popup.trigger === 'on-scroll'))
  return (
    <>
      <PopupQueue popups={popups} />
      {board.layout === 'feed' ? <FeedBoard /> : <SearchBoard board={board} />}
    </>
  )
}
