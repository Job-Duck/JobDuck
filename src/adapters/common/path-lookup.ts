import { existsSync } from 'node:fs'
import { delimiter, join } from 'node:path'

export function onPath(binary: string, pathEnv = process.env.PATH ?? ''): boolean {
  const names = process.platform === 'win32' ? [`${binary}.cmd`, `${binary}.exe`, binary] : [binary]
  return pathEnv.split(delimiter).filter(Boolean).some((dir) => names.some((name) => existsSync(join(dir, name))))
}
