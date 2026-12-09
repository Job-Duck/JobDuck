import { cn } from '@/lib/utils'
import { type ResumeJSON, contactLine, sectionTitle } from '@/lib/cvs'
import { SectionRenderer } from './section-renderer'

interface ResumeDocumentProps {
  resume: ResumeJSON
  className?: string
}

export function ResumeDocument({ resume, className }: ResumeDocumentProps) {
  const { header } = resume
  const contact = contactLine(header)
  return (
    <article className={cn('font-sans text-[13.5px] leading-normal text-neutral-900', className)}>
      <h1 className="mb-1 text-[28px] leading-tight font-bold tracking-tight text-neutral-950 break-after-avoid">{header.name || 'Unnamed'}</h1>
      {contact && <p className="mb-6 text-[12.5px] text-neutral-600">{contact}</p>}
      {header.title && <p className="mb-2 text-sm font-semibold text-neutral-800">{header.title}</p>}
      {header.summary && <p className="mb-3">{header.summary}</p>}
      {resume.sections.map((section, index) => (
        <section key={index}>
          <h2 className="mt-5 mb-2 break-after-avoid border-b-[1.5px] border-slate-200 pb-1 text-[11px] font-bold tracking-[1.4px] text-blue-600 uppercase [print-color-adjust:exact]">
            {sectionTitle(section.type)}
          </h2>
          <SectionRenderer section={section} />
        </section>
      ))}
    </article>
  )
}
