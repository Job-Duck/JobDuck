import type {
  BrowserOption, HeadlessCommand, HeadlessField, HeadlessRequest, HostAdapter, StreamedField, StreamedRequest,
} from './host-adapter'

export type HeadlessBuild = { ok: true; command: HeadlessCommand } | { ok: false; unsupported: HeadlessField[] }
export type StreamedBuild = { ok: true; command: HeadlessCommand } | { ok: false; unsupported: StreamedField[] }

const knowsBrowser = (adapter: HostAdapter, id: string) => adapter.browse?.options.some((option) => option.id === id) ?? false

function unsupportedIn<Request extends HeadlessRequest>(
  adapter: HostAdapter, request: Request, supports: readonly (keyof Request)[],
): Array<keyof Request> {
  return (Object.keys(request) as Array<keyof Request>).filter((field) =>
    request[field] !== undefined
    && (!supports.includes(field) || (field === 'browser' && !knowsBrowser(adapter, request.browser!))))
}

export function unsupportedFields(adapter: HostAdapter, request: HeadlessRequest): HeadlessField[] {
  return unsupportedIn(adapter, request, adapter.headless.supports)
}

export function headlessCommand(adapter: HostAdapter, request: HeadlessRequest): HeadlessBuild {
  const unsupported = unsupportedFields(adapter, request)
  return unsupported.length > 0 ? { ok: false, unsupported } : { ok: true, command: adapter.headless.command(request) }
}

export function streamedCommand(adapter: HostAdapter, request: StreamedRequest): StreamedBuild {
  const streamed = adapter.headless.streamed
  if (!streamed) throw new Error(`${adapter.label} has no streamed headless run`)
  const unsupported = unsupportedIn(adapter, request, streamed.supports)
  return unsupported.length > 0 ? { ok: false, unsupported } : { ok: true, command: streamed.command(request) }
}

export function browserOption(adapter: HostAdapter, id: string | undefined = adapter.browse?.defaultOption): BrowserOption {
  const options = adapter.browse?.options ?? []
  const option = options.find((candidate) => candidate.id === id)
  if (!option) {
    throw new Error(`unknown browser "${id}" for ${adapter.label} (expected one of ${options.map((entry) => entry.id).join(', ') || 'none'})`)
  }
  return option
}
