export interface CapturedOutput {
  lines: string[]
  errors: string[]
  out(line: string): void
  err(line: string): void
  clear(): void
}

export function captureOutput(): CapturedOutput {
  const lines: string[] = []
  const errors: string[] = []
  return {
    lines,
    errors,
    out: (line) => { lines.push(line) },
    err: (line) => { errors.push(line) },
    clear: () => {
      lines.length = 0
      errors.length = 0
    },
  }
}
