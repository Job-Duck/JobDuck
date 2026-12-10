import type { BulletSource, ContactInfo, Entry, ResolvedPart, ResumeHeader, ResumeJSON, Section } from '../../../src/engine/cv/resume'
import type { StorageLike } from './board-density'
import { hashFor } from './routing'

export type { BulletSource, ResumeJSON, Section } from '../../../src/engine/cv/resume'

export type CvKind = 'original' | 'tailored' | 'backfilled' | 'current' | 'uploaded'

export const CURRENT_CV_ID = 'current'

export interface CvSummary {
  id: number | string
  kind: CvKind
  label: string | null
  posting_id: number | null
  parent_id: number | null
  file_path: string | null
  created_at: string
  part_count?: number
  sha256?: string
  /** Who edited the CV, when it is an edit of its parent_id; null otherwise. */
  edited_by?: 'user' | 'agent' | null
  /** The user's Base CV, the one agents tailor from. */
  is_base?: boolean
  /** When the user approved the CV; null when not approved. */
  approved_at?: string | null
}

interface StoredPartRefs {
  position: number
  block_version: number | null
  fact_revision_id: number | null
  skill_revision_id: number | null
}

/** A CV part as GET /api/cvs/:id returns it: its stored references and the content one of them resolves to. */
export type CvPartView = StoredPartRefs & ResolvedPart

export interface CvFileView {
  path: string
  sha256: string
  absolute_path: string
  exists: boolean
  unchanged: boolean
}

export interface CvPosting {
  id: number
  title: string
  company: string
}

export interface CvDetail {
  cv: CvSummary
  parts: CvPartView[]
  resume: ResumeJSON
  file: CvFileView | null
  /** The posting a tailored CV was made for; absent for the Current Profile. */
  posting?: CvPosting | null
  /** A tailored CV the user must approve before it is submitted, while [apply] approve_tailored_cv is on. */
  approval_required?: boolean
}

const KIND_LABELS: Record<CvKind, string> = {
  original: 'Original', tailored: 'Tailored', backfilled: 'Backfilled', current: 'Live', uploaded: 'Uploaded',
}

const SECTION_TITLES: Record<string, string> = {
  experience: 'Professional Experience',
  volunteer: 'Volunteer Experience',
  teaching: 'Teaching Experience',
  projects: 'Projects',
  skills: 'Technical Skills',
  technical_skills: 'Technical Skills',
  soft_skills: 'Skills',
  education: 'Education',
  honours_awards: 'Honours & Awards',
  achievements: 'Achievements',
  interests: 'Interests',
  organizations: 'Organizations',
  causes: 'Causes',
  certifications: 'Certifications',
  languages: 'Languages',
  references: 'References',
}

export const cvKindLabel = (kind: CvKind) => KIND_LABELS[kind] ?? kind

export const cvTitle = (cv: Pick<CvSummary, 'id' | 'label'>) =>
  cv.id === CURRENT_CV_ID ? 'Current Profile' : cv.label?.trim() || `CV ${cv.id}`

export const sectionTitle = (type: string) =>
  SECTION_TITLES[type] ?? type.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())

export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path

const CONTACT_ORDER = ['email', 'phone', 'city', 'linkedin', 'github', 'website'] as const satisfies readonly (keyof ContactInfo)[]
type ContactKey = (typeof CONTACT_ORDER)[number]

export interface ContactPart {
  key: ContactKey
  text: string
  href: string | null
}

const EMAIL = /^[^\s@?&#/:,]+@[^\s@?&#/:,]+\.[^\s@?&#/:,]+$/
const MIN_PHONE_DIGITS = 3
const HAS_SCHEME = /^[a-z][a-z\d+.-]*:/i

function webHref(text: string): string | null {
  if (/\s/.test(text)) return null
  const withScheme = HAS_SCHEME.test(text) ? text : `https://${text}`
  try {
    const url = new URL(withScheme)
    return ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.') ? url.href : null
  } catch {
    return null
  }
}

/** Where a contact detail links to: mailto: for the email, tel: for the phone, the page for a web address; null for the city or text that is none of these. */
export function contactHref(key: ContactKey, text: string): string | null {
  const value = text.trim()
  if (key === 'city' || value === '') return null
  if (key === 'email') return EMAIL.test(value) ? `mailto:${value}` : null
  if (key === 'phone') {
    const dialed = value.replace(/[^\d+]/g, '')
    return dialed.replace(/\D/g, '').length >= MIN_PHONE_DIGITS ? `tel:${dialed}` : null
  }
  return webHref(value)
}

/** The CV header's contact details in print order, each with its text as written and its link. */
export function contactParts({ contact }: ResumeHeader): ContactPart[] {
  return CONTACT_ORDER.flatMap((key) => {
    const text = contact[key]
    return typeof text === 'string' && text.trim() !== '' ? [{ key, text, href: contactHref(key, text) }] : []
  })
}

export const CONTACT_SEPARATOR = ' | '

export const contactLine = (header: ResumeHeader): string => contactParts(header).map(({ text }) => text).join(CONTACT_SEPARATOR)

/** A contact link's anchor attributes: a web address opens in a new tab, mailto: and tel: hand off to the mail or phone app. */
export const contactLinkAttributes = (href: string): { href: string; target?: '_blank'; rel?: 'noreferrer' } =>
  /^https?:/.test(href) ? { href, target: '_blank', rel: 'noreferrer' } : { href }

export const CVS_TABS = [
  { id: 'cvs', label: 'CVs' },
  { id: 'facts', label: 'Experience Facts' },
  { id: 'skills', label: 'Skills' },
] as const
export type CvsTab = (typeof CVS_TABS)[number]['id']

/** The CVs page tab a hash section names; the CVs tab when it names none or an unknown one. */
export const cvsTab = (section: string | null): CvsTab =>
  CVS_TABS.find((tab) => tab.id === section)?.id ?? 'cvs'

/** The CVs tab has the bare `#cvs`; the others carry their id as the section. */
export const cvsTabHref = (tab: CvsTab, query?: string): string =>
  hashFor({ view: 'cvs', section: tab === 'cvs' ? null : tab, query })

export const FACTS_HREF = cvsTabHref('facts')

/** An experience entry with no bullet at all, from a fact or the profile: the screen says so, the printed CV shows its title and dates only. */
export const lacksBullets = (section: Pick<Section, 'type'>, entry: Pick<Entry, 'bullets'>) =>
  section.type === 'experience' && entry.bullets.length === 0

/** The source of an entry's bullet, aligned by index; null when the CV recorded none for it. */
export const bulletSourceAt = (entry: Pick<Entry, 'bullet_sources'>, index: number): BulletSource | null =>
  entry.bullet_sources?.[index] ?? null

export const printTitle = (resume: ResumeJSON) => (resume.header.name.trim() ? `${resume.header.name.trim()} - Resume` : 'Resume')

/** Where an uploaded resume's original file is served, inline and same origin. */
export const uploadedCvUrl = (sha256: string) => `/api/cvs/uploaded/${sha256}`

export const isPdfFile = (path: string | null) => path !== null && /\.pdf$/i.test(path)

export type Paper = 'letter' | 'a4'

const CSS_PX_PER_INCH = 96
const MM_PER_INCH = 25.4
const inches = (length: number) => length * CSS_PX_PER_INCH
const millimetres = (length: number) => (length / MM_PER_INCH) * CSS_PX_PER_INCH

const LETTER_INCHES = { width: 8.5, height: 11 } as const
const A4_MM = { width: 210, height: 297 } as const
const MARGIN_INCHES = { y: 0.5, x: 0.6 } as const

export const PAPERS: Readonly<Record<Paper, { label: string; widthPx: number; heightPx: number }>> = {
  letter: { label: 'Letter', widthPx: inches(LETTER_INCHES.width), heightPx: inches(LETTER_INCHES.height) },
  a4: { label: 'A4', widthPx: millimetres(A4_MM.width), heightPx: millimetres(A4_MM.height) },
}

export const PAPER_KEY = 'cv-paper'
const DEFAULT_PAPER: Paper = 'letter'
export const isPaper = (value: unknown): value is Paper => value === 'letter' || value === 'a4'

const browserStorage = (storage?: StorageLike): StorageLike | undefined =>
  storage ?? (globalThis as { localStorage?: StorageLike }).localStorage

export function readPaper(storage?: StorageLike): Paper {
  try {
    const stored = browserStorage(storage)?.getItem(PAPER_KEY)
    return isPaper(stored) ? stored : DEFAULT_PAPER
  } catch {
    return DEFAULT_PAPER
  }
}

export function savePaper(paper: Paper, storage?: StorageLike): void {
  try {
    browserStorage(storage)?.setItem(PAPER_KEY, paper)
  } catch {
    return
  }
}

/** The sheet's inner margins, which print as the page margins: 0.5in top and bottom, 0.6in left and right. */
export const PAGE_MARGIN_PX = { y: inches(MARGIN_INCHES.y), x: inches(MARGIN_INCHES.x) } as const

/** Sub-pixel differences between the screen and the printed layout must never push a line past a page's end. */
const PAGE_FIT_TOLERANCE_PX = 2

/** The height (CSS px) a printed page holds between its top and bottom margins, less the tolerance. */
export const pageContentHeight = (paper: Paper) => PAPERS[paper].heightPx - 2 * PAGE_MARGIN_PX.y - PAGE_FIT_TOLERANCE_PX

const DEFAULT_PAGE_LIMIT = 2

/** `[cv] page_limit` from GET /api/permissions, the default when it is unset or not a positive whole number. */
export function pageLimitOf(permissions: unknown): number {
  const limit = (permissions as { cv?: { page_limit?: unknown } } | null)?.cv?.page_limit
  return typeof limit === 'number' && Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_PAGE_LIMIT
}
