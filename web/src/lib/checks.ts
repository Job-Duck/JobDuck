export const allChecked = (value: readonly string[], known: readonly string[]) =>
  known.length > 0 && known.every((option) => value.includes(option))

export function toggleChecked(value: readonly string[], known: readonly string[], option: string, on: boolean): string[] {
  const chosen = new Set(value)
  if (on) chosen.add(option)
  else chosen.delete(option)
  return [...known.filter((v) => chosen.has(v)), ...[...chosen].filter((v) => !known.includes(v))]
}

export function setAllChecked(value: readonly string[], known: readonly string[], on: boolean): string[] {
  const others = value.filter((v) => !known.includes(v))
  return on ? [...known, ...others] : others
}

export type CustomCheck = { value: string } | { error: string }

/** The option a typed entry adds once `normalize` accepts it and it is not listed yet, else why it is refused. */
export function customCheck(
  input: string, listed: readonly string[], normalize: (input: string) => string | null, example: string,
): CustomCheck {
  const value = normalize(input)
  if (value === null) return { error: `"${input.trim()}" is not valid. Try ${example}.` }
  if (listed.includes(value)) return { error: `${value} is already in the list.` }
  return { value }
}

/** The options outside `known`: those already shown, checked or not, then any other in the value, each once. */
export const customOptions = (value: readonly string[], known: readonly string[], shown: readonly string[]): string[] =>
  [...new Set([...shown, ...value.filter((option) => !known.includes(option))])]
