import { closeSync, openSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs'
import type { SessionFiles } from '../host-adapter'

const isMissing = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '')

function orWhenMissing<T>(read: () => T, fallback: T): T {
  try {
    return read()
  } catch (error) {
    if (isMissing(error)) return fallback
    throw error
  }
}

/** Opens files only for reading, and reads at most maxBytes from the start of each. */
export const nodeSessionFiles: SessionFiles = {
  realpath: (path) => orWhenMissing(() => realpathSync(path), path),
  list: (dir) => orWhenMissing(() => readdirSync(dir), []),
  mtimeMs: (path) => orWhenMissing(() => {
    const stat = statSync(path)
    return stat.isFile() ? stat.mtimeMs : null
  }, null),
  readHead: (path, maxBytes) => {
    const fd = openSync(path, 'r')
    try {
      const buffer = Buffer.alloc(maxBytes)
      const read = readSync(fd, buffer, 0, maxBytes, 0)
      return buffer.subarray(0, read).toString('utf8')
    } finally {
      closeSync(fd)
    }
  },
}
