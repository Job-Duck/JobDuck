import type { BrowserOption, HeadlessCommand, HeadlessField, HeadlessRequest, HostAdapter } from './host-adapter'

export type HeadlessBuild = { ok: true; command: HeadlessCommand } | { ok: false; unsupported: HeadlessField[] }

const knowsBrowser = (adapter: HostAdapter, id: string) => adapter.browse?.options.some((option) => option.id === id) ?? false

export function unsupportedFields(adapter: HostAdapter, request: HeadlessRequest): HeadlessField[] {
  return (Object.keys(request) as HeadlessField[]).filter((field) =>
    request[field] !== undefined
    && (!adapter.headless.supports.includes(field) || (field === 'browser' && !knowsBrowser(adapter, request.browser!))))
}

export function headlessCommand(adapter: HostAdapter, request: HeadlessRequest): HeadlessBuild {
  const unsupported = unsupportedFields(adapter, request)
  return unsupported.length > 0 ? { ok: false, unsupported } : { ok: true, command: adapter.headless.command(request) }
}

export function browserOption(adapter: HostAdapter, id: string | undefined = adapter.browse?.defaultOption): BrowserOption {
  const options = adapter.browse?.options ?? []
  const option = options.find((candidate) => candidate.id === id)
  if (!option) {
    throw new Error(`unknown browser "${id}" for ${adapter.label} (expected one of ${options.map((entry) => entry.id).join(', ') || 'none'})`)
  }
  return option
}
