export const numberText = (value: unknown): string =>
  typeof value === 'number' && Number.isFinite(value) ? String(value) : ''

export function parseNumberText(text: string, min: number, max: number): number | undefined {
  if (text.trim() === '') return undefined
  const parsed = Number(text)
  if (!Number.isFinite(parsed)) return undefined
  return Math.min(max, Math.max(min, parsed))
}
