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
    <article
      className={cn(
        'mx-auto w-full max-w-[816px] rounded-md bg-white px-6 py-8 font-sans text-[13.5px] leading-normal text-neutral-900 shadow-sm ring-1 ring-black/5 sm:px-14 sm:py-12',
        'print:max-w-none print:rounded-none print:p-0 print:text-xs print:leading-snug print:shadow-none print:ring-0',
        className,
      )}
    >
      <h1 className="mb-1 text-[28px] leading-tight font-bold tracking-tight text-neutral-950 print:text-2xl">{header.name || 'Unnamed'}</h1>
      {contact && <p className="mb-6 text-[12.5px] text-neutral-600">{contact}</p>}
      {header.title && <p className="mb-2 text-sm font-semibold text-neutral-800">{header.title}</p>}
      {header.summary && <p className="mb-3">{header.summary}</p>}
      {resume.sections.map((section, index) => (
        <section key={index}>
          <h2 className="mt-5 mb-2 border-b-[1.5px] border-slate-200 pb-1 text-[11px] font-bold tracking-[1.4px] text-blue-600 uppercase [print-color-adjust:exact] print:break-after-avoid print:text-sm">
            {sectionTitle(section.type)}
          </h2>
          <SectionRenderer section={section} />
        </section>
      ))}
    </article>
  )
}
