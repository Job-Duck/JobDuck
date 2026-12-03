import { type ScheduleSettings, readStoredPermissions } from '../permissions/permissions'
import { type HostId, defaultHostId } from '../../adapters/registry'
import { permissionsPath } from '../common/paths'

export interface EffectiveSchedule {
  enabled: boolean
  time: string
  mode: ScheduleSettings['mode']
  host: HostId
  /** True when `host` came from `[schedule] host`, false when it was picked as the first registered host. */
  host_set: boolean
}

export function effectiveSchedule(settings: ScheduleSettings, workspace: string, home: string, userHome?: string): EffectiveSchedule {
  return {
    enabled: settings.enabled,
    time: settings.time,
    mode: settings.mode,
    host: settings.host ?? defaultHostId({ workspace, home, userHome, dryRun: true }),
    host_set: settings.host !== undefined,
  }
}

export function readSchedule(home: string, workspace: string, userHome?: string): EffectiveSchedule {
  return effectiveSchedule(readStoredPermissions(permissionsPath(home)).permissions.schedule, workspace, home, userHome)
}
