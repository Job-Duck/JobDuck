import { useMemo, useState } from 'react'
import { CheckIcon, XIcon } from 'lucide-react'
import { LoadError } from '@/components/load-states'
import { BulletHighlightContext } from '@/components/resume/bullet-highlight'
import { CvSheet } from '@/components/resume/cv-sheet'
import { PaperSelect, usePaper } from '@/components/resume/paper-select'
import { PrintCvButton } from '@/components/resume/print-cv-button'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useCv } from '@/hooks/use-cv'
import { errorMessage, postJSON } from '@/lib/api'
import { changesLabel, cvChanges } from '@/lib/cv-agent'
import { cvTitle } from '@/lib/cvs'
import { ApprovalBadge, KindBadges } from './cv-badges'
import { DraftButtons, DraftEditor, EditButton, draftDirty, useConfirmLeave, useCvDraft } from './cv-editing'

export const approvePath = (id: number) => `/api/cvs/${id}/approve`

interface CvComparisonProps {
  cvId: number
  parentId: number
  /** Leaves the comparison; the CV stays saved, since the store never deletes one. */
  onDiscard: () => void
  /** A CV saved from the Edit here: a new one, which needs its own approval. */
  onSaved: (id: number) => void
  onApproved?: () => void
}

/**
 * An agent's or the user's edit of a CV beside the CV it came from, its reworded bullets highlighted. A tailored CV shows
 * the posting it is for and its approval, with Approve; Edit opens the editor on it, and Discard just leaves it. Key it by
 * the CV shown, so another CV starts with no approval of its own.
 */
export function CvComparison({ cvId, parentId, onDiscard, onSaved, onApproved }: CvComparisonProps) {
  const { cv, error, retry } = useCv(cvId)
  const { cv: parent, error: parentError, retry: retryParent } = useCv(parentId)
  const [paper, setPaper] = usePaper()
  const [approvedNow, setApprovedNow] = useState<string | null>(null)
  const [approving, setApproving] = useState(false)
  const [approveError, setApproveError] = useState<string | null>(null)
  const draft = useCvDraft(cvId, onSaved)
  const dirty = draftDirty(draft.draft, cv?.resume ?? null)
  useConfirmLeave(dirty)
  const changes = useMemo(() => (cv && parent ? cvChanges(parent.resume, cv.resume) : null), [cv, parent])

  if (error || parentError) return <LoadError message={error ?? parentError ?? ''} onRetry={() => { retry(); retryParent() }} />
  if (!cv || !parent || !changes) return <Skeleton className="h-[600px] w-full" />

  const tailored = cv.cv.kind === 'tailored'
  const approvedAt = approvedNow ?? cv.cv.approved_at ?? null
  const approve = async () => {
    setApproving(true)
    setApproveError(null)
    try {
      const { approval } = await postJSON<{ approval: { approved_at: string } }>(approvePath(cvId))
      setApprovedNow(approval.approved_at)
      onApproved?.()
    } catch (failure) {
      setApproveError(errorMessage(failure))
    } finally {
      setApproving(false)
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex min-w-0 flex-wrap items-center gap-2 text-base font-medium">
          <span className="truncate">{cvTitle(cv.cv)}</span>
          <KindBadges cv={cv.cv} />
          {tailored && <ApprovalBadge approvedAt={approvedAt} required={approvedAt === null && cv.approval_required === true} />}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {draft.draft === null
            ? (
              <>
                <PaperSelect paper={paper} onChange={setPaper} />
                <PrintCvButton resume={cv.resume} paper={paper} />
                {tailored && approvedAt === null && (
                  <Button type="button" size="sm" disabled={approving} onClick={() => void approve()}>
                    <CheckIcon data-icon="inline-start" />
                    {approving ? 'Approving…' : 'Approve'}
                  </Button>
                )}
                <EditButton onClick={() => draft.edit(cv.resume)} />
                <Button type="button" variant="ghost" size="sm" onClick={onDiscard}>
                  <XIcon data-icon="inline-start" />
                  Discard
                </Button>
              </>
            )
            : <DraftButtons draft={draft} dirty={dirty} />}
        </div>
      </div>
      {cv.posting && (
        <p className="text-sm text-muted-foreground">Tailored for {cv.posting.title} at {cv.posting.company}</p>
      )}
      {approveError && <p className="text-sm text-destructive" role="alert">{approveError}</p>}
      {draft.draft !== null
        ? <DraftEditor draft={draft} resume={draft.draft} paper={paper} hint={tailored ? 'The edited copy needs its own approval.' : undefined} />
        : (
          <>
            <p className="text-sm text-muted-foreground" role="status">
              {changesLabel(changes)}
              {changes.changed.size > 0 && <> · <span className="rounded-sm bg-amber-100 px-1 text-neutral-900">Highlighted</span> bullets changed</>}
            </p>
            <div className="@container">
              <div className="grid gap-4 @4xl:grid-cols-2">
              <figure className="min-w-0 space-y-2">
                <figcaption className="text-sm font-medium">
                  {parent.cv.is_base ? 'Base CV' : 'Before'}: {cvTitle(parent.cv)}
                </figcaption>
                <div className="rounded-lg bg-muted p-4">
                  <CvSheet resume={parent.resume} paper={paper} fit />
                </div>
              </figure>
              <figure className="min-w-0 space-y-2">
                <figcaption className="text-sm font-medium">{tailored ? 'Tailored' : 'Polished'}: {cvTitle(cv.cv)}</figcaption>
                <div className="rounded-lg bg-muted p-4">
                  <BulletHighlightContext.Provider value={changes.changed}>
                    <CvSheet resume={cv.resume} paper={paper} fit />
                  </BulletHighlightContext.Provider>
                </div>
              </figure>
              </div>
            </div>
          </>
        )}
    </div>
  )
}
