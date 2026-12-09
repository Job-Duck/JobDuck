import { useState } from 'react'
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { type BulletSource, PROFILE_FACTS_HREF } from '@/lib/cvs'

const HOVER_DELAY_MS = 150

/** A quiet dot in the sheet's left margin beside a bullet; hovering or focusing it tells where the bullet came from. */
export function BulletSourceMarker({ source }: { source: BulletSource }) {
  const [open, setOpen] = useState(false)
  const fact = source.kind === 'fact'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        delay={HOVER_DELAY_MS}
        onFocus={() => setOpen(true)}
        aria-label={fact ? `Source: fact from ${source.project || 'no project'}` : 'Source: your profile'}
        className="cv-source-marker absolute top-[0.55em] right-[calc(100%+1.1rem)] size-1.5 rounded-full bg-neutral-300 outline-offset-2 transition-colors hover:bg-blue-500 focus-visible:bg-blue-500 data-popup-open:bg-blue-500 print:hidden"
      />
      <PopoverContent side="left" align="start" className="w-60 text-xs">
        <PopoverHeader>
          <PopoverTitle className="text-sm">{fact ? 'From an Experience Fact' : 'From Your Profile'}</PopoverTitle>
          <PopoverDescription>
            {fact
              ? <>{source.project || 'No project'} · Revision {source.revision}</>
              : 'This bullet is written in the experience entry of your profile.'}
          </PopoverDescription>
        </PopoverHeader>
        {fact && (
          <a href={PROFILE_FACTS_HREF} className="text-xs font-medium text-primary underline underline-offset-4">
            Open in Profile Facts
          </a>
        )}
      </PopoverContent>
    </Popover>
  )
}
