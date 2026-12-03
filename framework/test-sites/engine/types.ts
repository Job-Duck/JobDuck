export type FieldKind = 'text' | 'email' | 'tel' | 'url' | 'textarea' | 'select' | 'radio' | 'checkbox' | 'file' | 'date'

export interface FieldSpec {
  id: string
  label: string
  kind: FieldKind
  required?: boolean
  options?: string[]
  prefill?: keyof Applicant
  accept?: string[]
}

export type GateKind = 'sign-in' | 'create-account' | 'human-check' | 'email-code' | 'set-password'

export type StepKind = 'form' | 'gate' | 'review'

export interface StepSpec {
  id: string
  title: string
  kind: StepKind
  fields?: FieldSpec[]
  gate?: GateKind
  parsesResume?: boolean
  confirm?: string
}

export type AccountScope = 'site' | 'employer'

export interface FlowSpec {
  id: string
  steps: StepSpec[]
  sessionTimeoutMinutes?: number
  accountScope?: AccountScope
}

export type ApplyTarget =
  | { mode: 'flow'; flowId: string }
  | { mode: 'one-click'; flowId: string }
  | { mode: 'external'; siteId: string }
  | { mode: 'unavailable' }

export interface Posting {
  id: string
  title: string
  company: string
  location: string
  remote: boolean
  employmentType: string
  level: string
  salaryMin?: number
  salaryMax?: number
  postedDaysAgo: number
  description: string
  tags: string[]
  apply: ApplyTarget
}

export type PopupTrigger = 'on-load' | 'on-scroll' | 'on-view'

export interface PopupSpec {
  id: string
  title: string
  body: string
  trigger: PopupTrigger
  dismissLabel: string
}

export type BoardLayout = 'search' | 'feed'

export type SignInWall = 'none' | 'to-search' | 'to-view' | 'to-apply'

export type BoardFilter =
  | 'keyword' | 'location' | 'remote' | 'employmentType' | 'level' | 'postedWithinDays' | 'salaryMin'

export interface BoardSpec {
  layout: BoardLayout
  signIn: SignInWall
  popups: PopupSpec[]
  filters: BoardFilter[]
  pageSize?: number
}

export type SiteKind = 'board' | 'ats'

export interface Employer {
  id: string
  name: string
}

export interface SiteConfig {
  id: string
  name: string
  kind: SiteKind
  tagline: string
  mimics: string
  board?: BoardSpec
  flows: FlowSpec[]
  postings: string[]
  employers?: Employer[]
}

export interface Applicant {
  firstName: string
  lastName: string
  email: string
  phone: string
  city: string
  country: string
  linkedinUrl: string
  portfolioUrl: string
  headline: string
  yearsExperience: number
  workAuthorization: string
  resumeFileName: string
  skills: string[]
}

export type FieldValue = string | boolean

export type ApplicationStatus = 'in-progress' | 'submitted' | 'expired' | 'abandoned'

export interface ApplicationState {
  id: string
  siteId: string
  flowId: string
  postingId: string
  employerId?: string
  applicantEmail: string
  status: ApplicationStatus
  stepIndex: number
  completedStepIds: string[]
  values: Record<string, FieldValue>
  codeSeed: number
  startedAt: number
  lastActivityAt: number
}

export interface StepInput {
  values?: Record<string, FieldValue>
  resume?: Partial<Applicant>
  humanConfirmed?: boolean
  code?: string
  email?: string
  password?: string
  confirmPassword?: string
}

export interface Submission {
  id: string
  siteId: string
  flowId: string
  postingId: string
  employerId?: string
  applicantEmail: string
  values: Record<string, FieldValue>
  files: string[]
  startedAt: number
  submittedAt: number
}

export type FlowEventType =
  | 'started' | 'step-completed' | 'gate-passed' | 'reached-review' | 'submitted' | 'duplicate-rejected' | 'expired'
  | 'abandoned'

export interface FlowEvent {
  at: number
  siteId: string
  postingId: string
  applicantEmail: string
  type: FlowEventType
  stepId?: string
}

export interface Account {
  siteId: string
  employerId?: string
  email: string
  passwordHash: string
}
