export function parseJsonOr<T>(text: string | null, fallback: T): unknown {
  if (text === null) return fallback
  try {
    return JSON.parse(text)
  } catch {
    return fallback
  }
}
