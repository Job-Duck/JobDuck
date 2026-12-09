import { useState } from 'react'
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { type BulletSource, PROFILE_FACTS_HREF } from '@/lib/cvs'
import { cn } from '@/lib/utils'

const HOVER_DELAY_MS = 150

function describe(source: BulletSource) {
  if (source.kind === 'user') {
    return { label: 'Source: added by you', title: 'Added by You', text: 'You wrote this bullet when you edited this CV.' }
  }
  const edited = source.edited ? ' You edited its text on this CV.' : ''
  if (source.kind === 'fact') {
    return {
      label: `Source: fact from ${source.project || 'no project'}${source.edited ? ', edited' : ''}`,
      title: source.edited ? 'From an Experience Fact, Edited' : 'From an Experience Fact',
      text: `${source.project || 'No project'} · Revision ${source.revision}.${edited}`,
    }
  }
  return {
    label: `Source: your profile${source.edited ? ', edited' : ''}`,
    title: source.edited ? 'From Your Profile, Edited' : 'From Your Profile',
    text: `This bullet is written in the experience entry of your profile.${edited}`,
  }
}

/** A quiet dot in the sheet's left margin beside a bullet; hovering or focusing it tells where the bullet came from. */
export function BulletSourceMarker({ source }: { source: BulletSource }) {
  const [open, setOpen] = useState(false)
  const { label, title, text } = describe(source)
  const changed = source.kind === 'user' || source.edited === true
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        delay={HOVER_DELAY_MS}
        onFocus={() => setOpen(true)}
        aria-label={label}
        className={cn(
          'cv-source-marker absolute top-[calc(var(--cv-page-push,0px)+0.55em)] right-[calc(100%+1.6rem)] size-1.5 rounded-full outline-offset-2 transition-colors hover:bg-blue-500 focus-visible:bg-blue-500 data-popup-open:bg-blue-500 print:hidden',
          changed ? 'bg-amber-400' : 'bg-neutral-300',
        )}
      />
      <PopoverContent side="left" align="start" className="w-60 text-xs">
        <PopoverHeader>
          <PopoverTitle className="text-sm">{title}</PopoverTitle>
          <PopoverDescription>{text}</PopoverDescription>
        </PopoverHeader>
        {source.kind === 'fact' && (
          <a href={PROFILE_FACTS_HREF} className="text-xs font-medium text-primary underline underline-offset-4">
            Open in Profile Facts
          </a>
        )}
      </PopoverContent>
    </Popover>
  )
}
