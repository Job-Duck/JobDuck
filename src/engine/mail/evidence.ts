/** The sort-mail skill accepts a quote only when it is longer than this many characters. */
export const MIN_EVIDENCE_LENGTH = 15

const CURLY_SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032]/g
const CURLY_DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F\u2033]/g
const ANY_SPACE = /[\s\u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+/g

export function normaliseMailText(text: string): string {
  return text
    .replace(CURLY_SINGLE_QUOTES, "'")
    .replace(CURLY_DOUBLE_QUOTES, '"')
    .replace(ANY_SPACE, ' ')
    .trim()
}

/** True only when the normalised evidence is longer than MIN_EVIDENCE_LENGTH and appears in the normalised body. */
export function evidenceInBody(body: string, evidence: string): boolean {
  const quote = normaliseMailText(evidence)
  return quote.length > MIN_EVIDENCE_LENGTH && normaliseMailText(body).includes(quote)
}
