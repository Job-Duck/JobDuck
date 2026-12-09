import { splitList } from './paths'

/** How a fact's skill, tool or category key reads on the page: `data_pipelines` shows as "data pipelines". */
export const tagLabel = (tag: string) => tag.replace(/_/g, ' ')

/** The keys a comma-separated list of tags names, each written the way the store keeps it. */
export const tagsOf = (text: string) =>
  [...new Set(splitList(text).map((tag) => tag.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')).filter(Boolean))]

/** The editor's text for a list of keys, in the labels the read view shows; tagsOf maps it back. */
export const tagsText = (tags: readonly string[]) => tags.map(tagLabel).join(', ')

export const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index])
