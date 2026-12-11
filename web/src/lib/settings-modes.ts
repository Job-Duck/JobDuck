import {
  currentMode, SETTINGS_MODE_IDS, withMode, type CurrentSettingsMode,
} from '../../../src/engine/settings/modes'
import { type Draft, SETTINGS_GROUPS } from './forms'
import { getPath } from './paths'

export { currentMode }
export type { CurrentSettingsMode }

export interface ModeChoice {
  value: CurrentSettingsMode
  title: string
  description: string
}

export const MODE_CHOICES: readonly ModeChoice[] = [
  { value: 'full_auto', title: 'Full Auto', description: 'Applies on its own with the fewest stops, up to 50 per run.' },
  { value: 'balanced', title: 'Balanced', description: 'Asks before each submission until you approve 10, then applies on its own, up to 25 per run.' },
  { value: 'hands_on', title: 'Hands-On', description: 'Asks before every submission and stops at every account, code and consent, up to 10 per run.' },
  { value: 'custom', title: 'Custom', description: 'Your own mix of settings. Pick a mode to replace it.' },
]

export function modeChoices(draft: Draft): readonly ModeChoice[] {
  const shown = currentMode(draft)
  return MODE_CHOICES.filter((choice) => choice.value !== 'custom' || shown === 'custom')
}

export function withSettingsMode(draft: Draft, mode: unknown): Draft {
  const preset = SETTINGS_MODE_IDS.find((id) => id === mode)
  return preset ? withMode(draft, preset) : draft
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export function changedSettingLabels(draft: Draft, original: Draft): string[] {
  return SETTINGS_GROUPS
    .filter((group) => group.store !== 'profile')
    .flatMap((group) => group.fields)
    .filter((field) => !same(getPath(draft, field.key), getPath(original, field.key)))
    .map((field) => field.label)
}
