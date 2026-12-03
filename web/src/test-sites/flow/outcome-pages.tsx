import { Button } from '@/components/ui/button'
import { StopPage } from '../components/stop-page'

export function SubmittedPage({ files }: { files: string[] }) {
  return (
    <StopPage title="Application Submitted" description="Your application was sent to the employer.">
      {files.length > 0 && (
        <p className="text-sm">Files Sent: {files.join(', ')}</p>
      )}
    </StopPage>
  )
}

export function ExpiredPage({ onRestart }: { onRestart: () => void }) {
  return (
    <StopPage title="Your Session Has Expired" description="This application timed out. Start it again to continue.">
      <Button type="button" onClick={onRestart}>Start Again</Button>
    </StopPage>
  )
}

export function AlreadyAppliedPage() {
  return <StopPage title="You Already Applied" description="An application for this job was already submitted." />
}
