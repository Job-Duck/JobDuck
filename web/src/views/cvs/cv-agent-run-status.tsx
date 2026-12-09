import { LoaderCircleIcon } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { CvRunState } from '@/lib/cv-agent'

const RUNNING_TITLES = { polish: 'Your Agent Is Polishing This CV', tailor: 'Your Agent Is Tailoring Your CV' } as const

/** A polish or tailor run's progress with Cancel, then why it saved no CV; nothing once it saved one or before it starts. */
export function CvAgentRunStatus({ state, onCancel, onDismiss }: { state: CvRunState; onCancel: () => void; onDismiss: () => void }) {
  if (state.status === 'idle' || state.status === 'saved') return null
  if (state.status === 'running') {
    return (
      <Alert role="status">
        <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <AlertTitle>{RUNNING_TITLES[state.mode]}…</AlertTitle>
        <AlertDescription>
          <p>{state.steps.length > 0 ? state.steps.join(' · ') : 'Starting your agent on your own subscription.'}</p>
          <Button type="button" variant="outline" size="sm" className="mt-2" onClick={onCancel}>Cancel</Button>
        </AlertDescription>
      </Alert>
    )
  }
  const [title, text] = state.status === 'unsaved'
    ? ['No CV Saved', state.reason]
    : state.status === 'failed'
      ? ['The Run Failed', state.message]
      : ['Run Cancelled', 'Nothing was saved.']
  return (
    <Alert variant={state.status === 'failed' ? 'destructive' : 'default'}>
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p className="whitespace-pre-wrap">{text}</p>
        <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={onDismiss}>Dismiss</Button>
      </AlertDescription>
    </Alert>
  )
}
