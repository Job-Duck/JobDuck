import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { LinkButton } from '../components/link'
import { ApplyFlow } from '../flow/apply-flow'
import { paths } from '../router'
import { useSite } from '../site-context'
import type { Posting, ResolvedApplyTarget } from '../types'

const SCROLLING_DIALOG = 'max-h-[90vh] overflow-y-auto sm:max-w-lg'

function QuickApply({ posting }: { posting: Posting }) {
  return (
    <Dialog>
      <DialogTrigger render={<Button type="button" />}>Apply</DialogTrigger>
      <DialogContent className={SCROLLING_DIALOG}>
        <DialogHeader>
          <DialogTitle>Apply To {posting.title}</DialogTitle>
        </DialogHeader>
        <ApplyFlow postingId={posting.id} />
      </DialogContent>
    </Dialog>
  )
}

function OneClickApply({ posting }: { posting: Posting }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger render={<Button type="button" />}>Apply In One Click</AlertDialogTrigger>
      <AlertDialogContent className={SCROLLING_DIALOG}>
        <AlertDialogHeader>
          <AlertDialogTitle>Confirm Your Application To {posting.title}</AlertDialogTitle>
        </AlertDialogHeader>
        <ApplyFlow postingId={posting.id} />
        <AlertDialogFooter>
          <AlertDialogCancel>Close</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function ApplyAction({ posting, target }: { posting: Posting; target: ResolvedApplyTarget }) {
  const { site } = useSite()
  switch (target.mode) {
    case 'flow':
      return <QuickApply posting={posting} />
    case 'one-click':
      return <OneClickApply posting={posting} />
    case 'external':
      if (target.siteId === site.id) return <LinkButton href={paths.apply(site.id, posting.id)}>Apply</LinkButton>
      return <LinkButton href={target.path}>Apply On Company Site</LinkButton>
    case 'unavailable':
      return <p role="status" className="text-sm text-muted-foreground">{target.message}</p>
  }
}
