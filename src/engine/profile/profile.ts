import { z } from 'zod'
import { PROFILE_FIELDS, type FieldColumn, type FieldOption, type FieldSpec, type ProfileFieldSpec } from './profile-fields'

export { MATCH_STRICTNESS } from './profile-fields'

const RECORD_URL_ERROR = 'must be an absolute http(s) URL'

type Simplify<T> = { [K in keyof T]: T[K] } & {}

type ColumnValue<C> = C extends { type: 'strings' } ? string[] : string

type RecordOf<Cs extends readonly FieldColumn[]> = Simplify<{ [C in Cs[number] as C['key']]: ColumnValue<C> }>

type ValueOf<F> = F extends { type: 'boolean' } ? boolean
  : F extends { type: 'number' } ? number
  : F extends { type: 'select'; legacyText: true } ? string
  : F extends { type: 'select'; options: readonly FieldOption<infer V>[] } ? V
  : F extends { type: 'multi-select' | 'strings' } ? string[]
  : F extends { type: 'records'; columns: infer Cs extends readonly FieldColumn[] } ? RecordOf<Cs>[]
  : string

type Unprefixed<K, P extends string> = K extends `${P}${infer Rest}` ? Rest extends `${string}.${string}` ? never : Rest : never

type Level<Fs, P extends string> = Simplify<
  { [F in Fs as F extends { default: unknown; key: infer K } ? Unprefixed<K, P> : never]: ValueOf<F> }
  & { [F in Fs as F extends { default: unknown } ? never : F extends { key: infer K } ? Unprefixed<K, P> : never]?: ValueOf<F> }
>

type GroupOf<K> = K extends `${infer G}.${string}` ? G : never

type ProfileOf<Fs extends { key: string }> = Simplify<
  Level<Fs, ''> & { [G in GroupOf<Fs['key']>]: Level<Extract<Fs, { key: `${G}.${string}` }>, `${G}.`> }
>

const groupOf = (key: string) => key.includes('.') ? key.slice(0, key.indexOf('.')) : undefined
const leafOf = (key: string) => key.slice(key.indexOf('.') + 1)

function columnSchema(column: FieldColumn): z.ZodType {
  if (column.type === 'strings') return column.required ? z.array(z.string()) : z.array(z.string()).default(() => [])
  const text = column.type === 'url' ? z.url({ protocol: /^https?$/, error: RECORD_URL_ERROR }) : z.string()
  return column.required ? text : text.default('')
}

function recordSchema(columns: readonly FieldColumn[]) {
  return z.object(Object.fromEntries(columns.map((column) => [column.key, columnSchema(column)])))
}

export function fieldSchema(field: FieldSpec): z.ZodType {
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

export const storedFieldSchema = (field: FieldSpec): z.ZodType =>
  field.type === 'select' && field.legacyText ? z.string() : fieldSchema(field)

const withDefault = (field: FieldSpec) => {
  const schema = storedFieldSchema(field)
  return field.default === undefined ? schema.optional() : schema.default(() => structuredClone(field.default))
}

export const PROFILE_SPECS: readonly FieldSpec[] = PROFILE_FIELDS.filter((field) => field.store === 'profile')

function profileShape(schemaOf: (field: FieldSpec) => z.ZodType, group: (shape: z.ZodRawShape) => z.ZodType) {
  const shape: Record<string, z.ZodType> = {}
  const groups = new Map<string, Record<string, z.ZodType>>()
  for (const field of PROFILE_SPECS) {
    const name = groupOf(field.key)
    if (name === undefined) shape[field.key] = schemaOf(field)
    else groups.set(name, { ...groups.get(name), [leafOf(field.key)]: schemaOf(field) })
  }
  for (const [name, members] of groups) shape[name] = group(members)
  return shape
}

const defaultedGroup = (members: z.ZodRawShape) => {
  const schema = z.object(members)
  return schema.default(() => schema.parse({}))
}

export type Profile = ProfileOf<ProfileFieldSpec>

export const Profile = z.object(profileShape(withDefault, defaultedGroup)) as unknown as z.ZodType<Profile>

export const ProfileUpdate = z.object(profileShape(
  (field) => fieldSchema(field).optional(),
  (members) => z.object(members).strict().optional(),
)).strict()

export const JobSite = recordSchema(PROFILE_SPECS.find((field) => field.key === 'job_sites')?.columns ?? [])

export type JobSite = Profile['job_sites'][number]
