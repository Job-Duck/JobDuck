import { CopyIcon, FileTextIcon, LoaderCircleIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useFlash } from '@/hooks/use-flash'
import { errorMessage } from '@/lib/api'
import { OPEN_AGENT_HINT, PENDING_IMPORT_BODY, PENDING_IMPORT_TITLE, type PendingImport } from '@/lib/onboarding'

/** Covers the Profile page while files wait for the agent, with no close button, and ignores Escape and outside clicks. */
export function PendingImportModal({ pending }: { pending: PendingImport | null }) {
  const flash = useFlash()

  const copy = async (path: string) => {
    try {
      await navigator.clipboard.writeText(path)
      flash('Path copied.')
    } catch (error) {
      flash(`Could not copy the path: ${errorMessage(error)}`, true)
    }
  }

  return (
    <AlertDialog open={pending !== null} onOpenChange={() => undefined}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>{PENDING_IMPORT_TITLE}</AlertDialogTitle>
          <AlertDialogDescription>{PENDING_IMPORT_BODY}</AlertDialogDescription>
        </AlertDialogHeader>
        {pending && (
          <div className="grid gap-3 text-sm">
            <ul aria-label="Files waiting for your agent" className="grid gap-1">
              {pending.files.map((file) => (
                <li key={file} className="flex items-center gap-2 break-all">
                  <FileTextIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  {file}
                </li>
              ))}
            </ul>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Workspace</p>
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-2 py-1.5">
                <code className="min-w-0 flex-1 break-all text-xs">{pending.workspace}</code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Copy Workspace Path"
                  onClick={() => void copy(pending.workspace)}
                >
                  <CopyIcon aria-hidden="true" />
                </Button>
              </div>
            </div>
            <p>{OPEN_AGENT_HINT}</p>
            <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
              <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Waiting for your agent…
            </p>
          </div>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}
