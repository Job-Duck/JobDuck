import { quizOf, type Quiz } from './wizard'
import { basicsQuestionnaires } from './wizard-basics'
import { targetsOf, type Targets } from './wizard-targets'
import type { OnboardingStatus, SettingsFileView, ProfileView } from './types'

export const ONBOARDING_URL = '/api/onboarding'

export interface WizardStart {
  quiz: Quiz
  targets: Targets
  modules: Record<string, boolean>
  hasBasics: boolean
  profileFilled: boolean
}

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])

export const wizardStart = (profile: ProfileView, permissions: SettingsFileView, status: OnboardingStatus): WizardStart => ({
  quiz: quizOf(profile.fields),
  targets: targetsOf(profile.fields),
  modules: { ...permissions.permissions.modules },
  hasBasics: basicsQuestionnaires(list(profile.fields.locations)).length > 0,
  profileFilled: !status.profile_empty,
})
