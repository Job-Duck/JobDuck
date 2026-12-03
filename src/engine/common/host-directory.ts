export interface HostLocation {
  workspace: string
  home: string
  userHome?: string
}

export interface HostDirectory {
  ids: readonly [string, ...string[]]
  defaultHostId(location: HostLocation): string
  headlessArgv(hostId: string, prompt: string): string[]
}

let provided: HostDirectory | undefined

export function provideHostDirectory(directory: HostDirectory): void {
  provided = directory
}

export function hostDirectory(): HostDirectory {
  if (!provided) {
    throw new Error('the host directory was not provided: call provideHostDirectory(HOST_DIRECTORY) from src/adapters/registry at the process entry before loading permissions or schedules')
  }
  return provided
}
