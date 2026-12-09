export interface HostLocation {
  workspace: string
  home: string
  userHome?: string
}

export interface RunChoiceOption {
  value: string
  label: string
}

/** What a host offers for a dashboard chat run; empty lists when it offers no choice. */
export interface HostRunChoices {
  models: readonly string[]
  efforts: readonly string[]
}

export interface HostSummary {
  id: string
  label: string
  canChat: boolean
  models: readonly RunChoiceOption[]
  efforts: readonly string[]
}

export interface HostDirectory {
  ids: readonly [string, ...string[]]
  hosts: readonly HostSummary[]
  /** The model values and efforts a host offers; blank means the first host that can chat. */
  runChoices(hostId: string): HostRunChoices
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
