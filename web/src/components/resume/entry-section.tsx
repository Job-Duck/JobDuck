import { bulletSourceAt, lacksBullets, PROFILE_FACTS_HREF, type Section } from '@/lib/cvs'
import { cvBlock } from '@/lib/cv-pagination'
import { cn } from '@/lib/utils'
import { useBulletHighlight } from './bullet-highlight'
import { BulletSourceMarker } from './bullet-source-marker'

const present = (text: string | null | undefined): text is string => typeof text === 'string' && text.trim() !== ''

export function EntrySection({ section }: { section: Section }) {
  const highlighted = useBulletHighlight()
  return (
    <>
      {(section.entries ?? []).map((entry, index) => {
        const meta = present(entry.organization) || present(entry.organization_context) || present(entry.location)
        const hint = lacksBullets(section, entry)
        return (
          <div key={index} className="mb-3">
            <div {...cvBlock(entry.bullets.length > 0 || hint)}>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="mt-3 mb-0.5 text-sm font-semibold text-neutral-950">{entry.title}</h3>
                {present(entry.dates) && <span className="shrink-0 text-xs whitespace-nowrap text-neutral-600">{entry.dates}</span>}
              </div>
              {meta && (
                <p className="mb-1 text-[13px] text-neutral-700">
                  {present(entry.organization) && <span className="font-semibold">{entry.organization}</span>}
                  {present(entry.organization_context) && <>{' — '}{entry.organization_context}</>}
                  {present(entry.location) && <>{' · '}{entry.location}</>}
                </p>
              )}
              {present(entry.subtitle) && <p className="mb-1 text-[12.5px] text-neutral-600 italic">{entry.subtitle}</p>}
            </div>
            {entry.bullets.length > 0 && (
              <ul className="my-1 list-disc ps-4">
                {entry.bullets.map((bullet, bulletIndex) => {
                  const source = bulletSourceAt(entry, bulletIndex)
                  const changed = highlighted.has(bullet)
                  return (
                    <li
                      key={bulletIndex}
                      {...cvBlock()}
                      {...(changed ? { 'data-changed': '' } : {})}
                      className={cn('relative my-0.5 ps-0.5', changed && 'rounded-sm bg-amber-100 print:bg-transparent')}
                    >
                      {source && <BulletSourceMarker source={source} />}
                      {bullet}
                    </li>
                  )
                })}
              </ul>
            )}
            {hint && (
              <p {...cvBlock()} className="my-1 text-xs text-neutral-500 italic print:invisible">
                No Bullets Yet ·{' '}
                <a href={PROFILE_FACTS_HREF} className="underline underline-offset-4 hover:text-neutral-700">Add Experience Facts</a>
              </p>
            )}
          </div>
        )
      })}
    </>
  )
}
