import { readFileSync } from 'node:fs'
import { parse, stringify } from 'smol-toml'
import { z } from 'zod'
import { TEMPLATES } from '../assets'
import { PROFILE_FIELDS, type FieldColumn, type FieldOption, type FieldSpec, type ProfileFieldSpec } from './profile-fields'
import { profilePath } from '../paths'
import { checkRevision, parseOrExplain, readOr, revisionOf, writePrivateFile } from './files'

export { MATCH_STRICTNESS } from './profile-fields'

const RECORD_URL_ERROR = 'must be an absolute http(s) URL'

type Simplify<T> = { [K in keyof T]: T[K] } & {}

type ValueOf<F> = F extends { type: 'boolean' } ? boolean
  : F extends { type: 'number' } ? number
  : F extends { type: 'select'; options: readonly FieldOption<infer V>[] } ? V
  : F extends { type: 'multi-select' | 'strings' } ? string[]
  : F extends { type: 'records'; columns: readonly { key: infer C extends string }[] } ? Record<C, string>[]
  : string

type Unprefixed<K, P extends string> = K extends `${P}${infer Rest}` ? Rest extends `${string}.${string}` ? never : Rest : never

type Level<Fs, P extends string> = Simplify<
  { [F in Fs as F extends { default: unknown; key: infer K } ? Unprefixed<K, P> : never]: ValueOf<F> }
  & { [F in Fs as F extends { default: unknown } ? never : F extends { key: infer K } ? Unprefixed<K, P> : never]?: ValueOf<F> }
>

type GroupOf<K> = K extends `${infer G}.${string}` ? G : never

type FrontMatterOf<Fs extends { key: string }> = Simplify<
  Level<Fs, ''> & { [G in GroupOf<Fs['key']>]: Level<Extract<Fs, { key: `${G}.${string}` }>, `${G}.`> }
>

const groupOf = (key: string) => key.includes('.') ? key.slice(0, key.indexOf('.')) : undefined
const leafOf = (key: string) => key.slice(key.indexOf('.') + 1)

function recordSchema(columns: readonly FieldColumn[]) {
  return z.object(Object.fromEntries(columns.map((column) => {
    const text = column.type === 'url' ? z.url({ protocol: /^https?$/, error: RECORD_URL_ERROR }) : z.string()
    return [column.key, column.required ? text : text.default('')]
  })))
}

function valueSchema(field: FieldSpec): z.ZodType {
  switch (field.type) {
    case 'boolean': return z.boolean()
    case 'number': return field.min === undefined ? z.number() : z.number().min(field.min)
    case 'select': return z.enum((field.options ?? []).map((option) => option.value) as [string, ...string[]])
    case 'multi-select':
    case 'strings': return z.array(z.string())
    case 'records': return z.array(recordSchema(field.columns ?? []))
    default: return z.string()
  }
}

const withDefault = (field: FieldSpec) => {
  const schema = valueSchema(field)
  return field.default === undefined ? schema.optional() : schema.default(() => structuredClone(field.default))
}

const PROFILE_SPECS: readonly FieldSpec[] = PROFILE_FIELDS.filter((field) => field.store === 'profile')

function frontMatterShape(fieldSchema: (field: FieldSpec) => z.ZodType, group: (shape: z.ZodRawShape) => z.ZodType) {
  const shape: Record<string, z.ZodType> = {}
  const groups = new Map<string, Record<string, z.ZodType>>()
  for (const field of PROFILE_SPECS) {
    const name = groupOf(field.key)
    if (name === undefined) shape[field.key] = fieldSchema(field)
    else groups.set(name, { ...groups.get(name), [leafOf(field.key)]: fieldSchema(field) })
  }
  for (const [name, members] of groups) shape[name] = group(members)
  return shape
}

const defaultedGroup = (members: z.ZodRawShape) => {
  const schema = z.object(members)
  return schema.default(() => schema.parse({}))
}

export type ProfileFrontMatter = FrontMatterOf<ProfileFieldSpec>

export const ProfileFrontMatter = z.object(frontMatterShape(withDefault, defaultedGroup)) as unknown as z.ZodType<ProfileFrontMatter>

export const JobSite = recordSchema(PROFILE_SPECS.find((field) => field.key === 'job_sites')?.columns ?? [])

export type JobSite = ProfileFrontMatter['job_sites'][number]


export interface Profile {
  frontMatter: ProfileFrontMatter
  body: string
}

const FRONT_MATTER = /^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+\r?\n?([\s\S]*)$/

function splitFrontMatter(text: string): { raw: Record<string, unknown>; body: string } {
  const match = FRONT_MATTER.exec(text)
  if (!match) return { raw: {}, body: text }
  return { raw: parse(match[1] ?? '') as Record<string, unknown>, body: match[2] ?? '' }
}

export function parseProfile(text: string): Profile {
  const { raw, body } = splitFrontMatter(text)
  return { frontMatter: ProfileFrontMatter.parse(raw), body }
}

export function loadProfile(path = profilePath()): Profile {
  return parseProfile(readFileSync(path, 'utf8'))
}

export interface Section {
  title: string
  content: string
}

export interface ProfileBody {
  preamble: string
  sections: Section[]
}

const HEADING = /^# (.+?)\s*$/
const FENCE = /^\s*(```|~~~)/
const tidy = (lines: string[]) => lines.join('\n').replace(/^\s*\n/, '').trimEnd()

export function splitSections(body: string): ProfileBody {
  const preamble: string[] = []
  const sections: { title: string; lines: string[] }[] = []
  let fenced = false
  for (const line of body.split(/\r?\n/)) {
    if (FENCE.test(line)) fenced = !fenced
    const heading = fenced ? null : HEADING.exec(line)
    if (heading) sections.push({ title: heading[1]!, lines: [] })
    else (sections.at(-1)?.lines ?? preamble).push(line)
  }
  return { preamble: tidy(preamble), sections: sections.map(({ title, lines }) => ({ title, content: tidy(lines) })) }
}

export function joinSections({ preamble, sections }: ProfileBody): string {
  const parts = preamble === '' ? [] : [preamble]
  for (const { title, content } of sections) parts.push(content === '' ? `# ${title}` : `# ${title}\n\n${content}`)
  return `${parts.join('\n\n')}\n`
}

export function replaceSections(body: string, updates: Record<string, string>): string {
  const parsed = splitSections(body)
  for (const [title, content] of Object.entries(updates)) {
    const name = title.replace(/^#+\s*/, '').trim()
    if (name === '') throw new Error('section titles must not be empty')
    const existing = parsed.sections.find((section) => section.title.toLowerCase() === name.toLowerCase())
    const text = content.trim()
    if (existing) existing.content = text
    else parsed.sections.push({ title: name, content: text })
  }
  return joinSections(parsed)
}

export const TEMPLATE_SECTIONS: Section[] = splitSections(parseProfile(TEMPLATES['profile.md']!).body).sections

export function isPlaceholder(section: Section): boolean {
  const template = TEMPLATE_SECTIONS.find((candidate) => candidate.title === section.title)
  return template !== undefined && template.content === section.content
}

export const ProfileFrontMatterUpdate = z.object(frontMatterShape(
  (field) => valueSchema(field).optional(),
  (members) => z.object(members).strict().optional(),
)).strict()

export interface ProfileUpdate {
  frontMatter?: Record<string, unknown>
  sections?: Record<string, string>
  revision?: string
}

export interface StoredProfile extends Profile {
  revision: string
}

export function serializeProfile(frontMatter: Record<string, unknown>, body: string): string {
  return `+++\n${stringify(frontMatter).trimEnd()}\n+++\n\n${body.replace(/^\s+/, '').trimEnd()}\n`
}

export function readStoredProfile(path = profilePath()): StoredProfile {
  const text = readOr(path, TEMPLATES['profile.md']!)
  return { ...parseProfile(text), revision: revisionOf(text) }
}

export function updateProfile(update: ProfileUpdate, path = profilePath()): StoredProfile {
  const text = readOr(path, TEMPLATES['profile.md']!)
  checkRevision('profile.md', text, update.revision)
  const { raw, body } = splitFrontMatter(text)
  const current = ProfileFrontMatter.parse(raw)
  const changes = parseOrExplain(ProfileFrontMatterUpdate, update.frontMatter ?? {}, 'profile field')
  const links = { ...current.links, ...(changes.links as Partial<ProfileFrontMatter['links']> | undefined) }
  const frontMatter = parseOrExplain(ProfileFrontMatter, { ...current, ...changes, links }, 'profile field')
  const nextBody = update.sections ? replaceSections(body, update.sections) : body
  const next = serializeProfile({ ...raw, ...frontMatter }, nextBody)
  writePrivateFile(path, next)
  return { ...parseProfile(next), revision: revisionOf(next) }
}
