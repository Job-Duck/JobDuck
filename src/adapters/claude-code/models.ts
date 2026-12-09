import type { ModelChoice, ModelTiers } from '../host-adapter'

export const CLAUDE_MODELS: ModelTiers = { small: 'haiku', medium: 'sonnet', large: 'opus' }

export const CLAUDE_MODEL_CHOICES: readonly ModelChoice[] = [
  { value: 'fable', label: 'Fable' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' },
]

export const CLAUDE_EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']
