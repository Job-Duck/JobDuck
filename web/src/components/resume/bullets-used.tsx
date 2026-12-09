import { type CvPartView, bulletsUsed } from '@/lib/cvs'

export function BulletsUsed({ parts }: { parts: CvPartView[] }) {
  const bullets = bulletsUsed(parts)
  return (
    <div className="space-y-1.5">
      <h4 className="text-sm text-muted-foreground">Bullets Used</h4>
      {bullets.length === 0
        ? <p className="text-sm text-muted-foreground">This CV uses no profile facts.</p>
        : (
          <ol className="space-y-2 text-sm">
            {bullets.map((bullet, index) => (
              <li key={`${bullet.revisionId}-${index}`} className="space-y-0.5">
                <p className="text-xs text-muted-foreground">{bullet.source} · Revision {bullet.revisionId}</p>
                <p>{bullet.text}</p>
              </li>
            ))}
          </ol>
        )}
    </div>
  )
}
