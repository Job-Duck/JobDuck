import { Fragment } from 'react'
import { cn } from '@/lib/utils'
import { CONTACT_SEPARATOR, type ResumeJSON, contactParts } from '@/lib/cvs'
import { sectionHeading } from '@/lib/cv-edit'
import { cvBlock } from '@/lib/cv-pagination'
import { ContactLink } from './contact-link'
import { SectionRenderer } from './section-renderer'

/** The sheet's typography, shared by the read-only CV and the editor so editing never changes the layout. */
export const RESUME_CLASSES = {
  article: 'font-sans text-[13.5px] leading-normal text-neutral-900',
  name: 'mb-1 text-[28px] leading-tight font-bold tracking-tight text-neutral-950 break-after-avoid',
  contact: 'mb-6 text-[12.5px] text-neutral-600',
  title: 'mb-2 text-sm font-semibold text-neutral-800',
  summary: 'mb-3',
  heading: 'mt-5 mb-2 break-after-avoid border-b-[1.5px] border-slate-200 pb-1 text-[11px] font-bold tracking-[1.4px] text-blue-600 uppercase [print-color-adjust:exact]',
} as const

interface ResumeDocumentProps {
  resume: ResumeJSON
  className?: string
}

export function ResumeDocument({ resume, className }: ResumeDocumentProps) {
  const { header } = resume
  const contact = contactParts(header)
  return (
    <article className={cn(RESUME_CLASSES.article, className)}>
      <h1 {...cvBlock(true)} className={RESUME_CLASSES.name}>{header.name || 'Unnamed'}</h1>
      {contact.length > 0 && (
        <p {...cvBlock(true)} className={RESUME_CLASSES.contact}>
          {contact.map(({ key, text, href }, index) => (
            <Fragment key={key}>
              {index > 0 && CONTACT_SEPARATOR}
              {href ? <ContactLink href={href}>{text}</ContactLink> : text}
            </Fragment>
          ))}
        </p>
      )}
      {header.title && <p {...cvBlock(true)} className={RESUME_CLASSES.title}>{header.title}</p>}
      {header.summary && <p {...cvBlock()} className={cn(RESUME_CLASSES.summary, 'whitespace-pre-wrap')}>{header.summary}</p>}
      {resume.sections.map((section, index) => (
        <section key={index}>
          <h2 {...cvBlock(true)} className={RESUME_CLASSES.heading}>{sectionHeading(section)}</h2>
          <SectionRenderer section={section} />
        </section>
      ))}
    </article>
  )
}
