import type { z } from 'zod'

const issuePath = (issue: z.core.$ZodIssue) => issue.path.join('.')

export function formatIssues(error: z.ZodError): string {
  return error.issues.map((issue) => (issue.path.length > 0 ? `${issuePath(issue)}: ${issue.message}` : issue.message))
    .join('; ')
}

export function parseOrExplain<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const issue = result.error.issues[0]!
  const keys = 'keys' in issue && Array.isArray(issue.keys) ? `: ${issue.keys.join(', ')}` : ''
  throw new Error(`${what} ${issuePath(issue) || 'value'}: ${issue.message}${keys}`)
}
