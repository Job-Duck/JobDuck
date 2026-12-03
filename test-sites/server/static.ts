import { statSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { HTTP_NOT_FOUND, HTTP_SERVICE_UNAVAILABLE } from '../../src/engine/common/http-status'
import { jsonError } from './respond'

export const CLIENT_NOT_BUILT_MESSAGE =
  'The test sites client is not built yet: run the test sites client build, then reload this page.'

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function fileInside(publicDir: string, relativePath: string): string | undefined {
  const root = resolve(publicDir)
  const candidate = resolve(root, `.${sep}${relativePath}`)
  if (!candidate.startsWith(`${root}${sep}`)) return undefined
  return isFile(candidate) ? candidate : undefined
}

export interface StaticRequest {
  publicDir: string
  segments: string[]
  siteId?: string
}

export function serveStatic({ publicDir, segments, siteId }: StaticRequest): Response {
  const candidates = [segments.join('/'), ...(siteId === undefined ? [] : [segments.slice(1).join('/')])]
  const found = candidates.filter((path) => path !== '').map((path) => fileInside(publicDir, path)).find(Boolean)
  if (found) return new Response(Bun.file(found))
  if (segments.length > 0 && siteId === undefined) return jsonError(HTTP_NOT_FOUND, `no site or file at /${segments.join('/')}`)
  const index = join(publicDir, 'index.html')
  if (!isFile(index)) {
    return new Response(CLIENT_NOT_BUILT_MESSAGE, {
      status: HTTP_SERVICE_UNAVAILABLE, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
  return new Response(Bun.file(index))
}
