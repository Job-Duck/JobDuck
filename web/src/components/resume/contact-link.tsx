import type { ComponentProps } from 'react'
import { contactLinkAttributes } from '@/lib/cvs'

/** A contact detail as a link that looks exactly like the text around it, on screen and in print. */
export function ContactLink({ href, className, ...props }: ComponentProps<'a'> & { href: string }) {
  return <a {...props} {...contactLinkAttributes(href)} className={className ?? 'text-inherit no-underline'} />
}
