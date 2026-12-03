import type {
  ApplicationState, FlowSpec, PopupSpec, Posting, SiteConfig, SiteKind, StepSpec, Submission,
} from '../../../test-sites/engine/types'
import type { ResolvedApplyTarget, SearchPage } from '../../../test-sites/engine/board'

export type {
  BoardFilter, BoardSpec, FieldKind, FieldSpec, FieldValue, FlowSpec, GateKind, PopupSpec, Posting, SiteConfig, StepSpec,
} from '../../../test-sites/engine/types'
export type { ResolvedApplyTarget, SearchPage }

export interface SiteSummary {
  id: string
  name: string
  kind: SiteKind
  tagline: string
  mimics: string
}

export type SiteView = SiteConfig & { signedIn: boolean; email?: string }

export interface PostingDetail {
  posting: Posting
  applyTarget: ResolvedApplyTarget
  popups: PopupSpec[]
}

export interface ApplicationView {
  state: ApplicationState
  flow: FlowSpec
  step: StepSpec | null
  submission?: Submission
}

export interface StartChoice {
  employerId?: string
  flowId?: string
}

export type FieldErrors = Record<string, string>
