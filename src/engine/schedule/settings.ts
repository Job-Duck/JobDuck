import { type ScheduleSettings, readStoredPermissions } from '../permissions/permissions'
import { hostDirectory } from '../common/host-directory'
import { permissionsPath } from '../common/paths'

export interface EffectiveSchedule {
  enabled: boolean
  time: string
  mode: ScheduleSettings['mode']
  sort_mail: boolean
  host: string
  /** True when `host` came from `[schedule] host`, false when it was picked as the first registered host. */
  host_set: boolean
}

export function effectiveSchedule(settings: ScheduleSettings, workspace: string, home: string, userHome?: string): EffectiveSchedule {
  return {
    enabled: settings.enabled,
    time: settings.time,
    mode: settings.mode,
    sort_mail: settings.sort_mail,
    host: settings.host ?? hostDirectory().defaultHostId({ workspace, home, userHome }),
    host_set: settings.host !== undefined,
  }
}

export function readSchedule(home: string, workspace: string, userHome?: string): EffectiveSchedule {
  return effectiveSchedule(readStoredPermissions(permissionsPath(home)).permissions.schedule, workspace, home, userHome)
}
