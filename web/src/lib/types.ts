import type { PendingAction, PendingBlocker } from '../../../src/engine/applications/pending-reasons'
import type { MissingField } from '../../../src/engine/profile/profile-fields'

export interface ApplicationDocument {
  kind: 'job_description'
  path: string
  absolute_path: string | null
  exists: boolean
  original_name: string | null
}

export interface ApplicationRow {
  id: number
  status: string
  pending_reason: string | null
  pending_blocker: PendingBlocker | null
  pending_key: string | null
  title: string
  company: string
  location: string | null
  url: string | null
  work_mode: string | null
  note: string | null
  applied_at: string | null
  updated_at: string
  title_override: string | null
  company_override: string | null
  location_override: string | null
  salary_min: number | null
  salary_max: number | null
  salary_offered: number | null
  rsu: number | null
  options: number | null
  bonus: number | null
  sign_on: number | null
  relocation_fee: number | null
  currency: string | null
  country_override: string | null
  state_override: string | null
  city_override: string | null
  match_score: number | null
  salary_asked: number | null
  salary_asked_currency: string | null
  cv_id: number
  posting_id: number
  applied_via: string | null
  approval: string | null
  approved_at: string | null
  confirmation_url: string | null
  confirmation_ref: string | null
  posting_title: string
  posting_company: string
  posting_location: string | null
  posting_country: string | null
  posting_state: string | null
  posting_city: string | null
  posting_pay_min: number | null
  posting_pay_max: number | null
  posting_pay_period: string | null
  posting_currency: string | null
  posting_pay_stated: number | null
  posting_resolved_at: string | null
  documents: ApplicationDocument[]
}

export interface ApplicationEvent {
  id: number
  from_status: string | null
  to_status: string
  note: string | null
  source: string
  stage_type: string | null
  scheduled_at: string | null
  outcome: string | null
  occurred_at: string | null
  kind: FollowUpEventKind | null
  round_id: number | null
  created_at: string
}

export type FollowUpEventKind = 'thank_you_sent' | 'follow_up_sent'

export type FollowUpKind = 'thank_you' | 'follow_up'

export interface FollowUpItem {
  kind: FollowUpKind
  application_id: number
  round_id: number
  company: string
  title: string
  stage_type: string
  round_at: string
  due_at: string
  follow_ups_sent: number
  suggest_ghosted: boolean
}

/** One group of `GET /api/applications/pending`: the live pending applications sharing a blocker and key. */
export interface PendingGroup {
  blocker: PendingBlocker
  label: string
  key: string | null
  count: number
  ids: number[]
  companies: string[]
  sample_pending_reason: string
  actions: readonly PendingAction[]
  answered?: boolean
}

export interface PendingGroups {
  groups: PendingGroup[]
}

export interface ResolvePendingResult {
  changed: number
  ids: number[]
  skipped: number[]
}

export interface FollowUps {
  wait_business_days: number
  items: FollowUpItem[]
}

export type NeedsYouKind = 'offers' | 'interviews' | 'assessments' | 'recruiters'

/** One kept mail thread of `GET /api/needs-you`: labelled and left in the Inbox until the user marks it handled. */
export interface NeedsYouThread {
  thread_id: string
  kind: NeedsYouKind
  label: string
  account: string | null
  checked_at: string
  company: string | null
  application: { id: number; company: string; title: string } | null
  round: { id: number; stage_type: string; scheduled_at: string | null } | null
}

export type UpcomingWhen = 'today' | 'tomorrow' | 'later'

/** One interview round of `GET /api/interviews/upcoming`, soonest first. */
export interface UpcomingInterview {
  id: number
  application: { id: number; company: string; title: string }
  stage_type: string
  scheduled_at: string
  when: UpcomingWhen
}

export interface Contact {
  name: string
  title?: string
  email?: string
  phone?: string
  linkedin?: string
}

export type StageKind = 'interviewing' | 'offered'

export interface Stage extends ApplicationEvent {
  to_status: StageKind
  stage_type: string
  contacts: Contact[]
}

export interface StageTypes {
  interviewing: string[]
  offered: string[]
  outcomes: string[]
}

export interface Outcome {
  id: number
  kind: string
  status: string
  company: string | null
  title: string | null
  job_ref: string | null
  received_at: string
  scheduled_at: string | null
  application_id: number | null
}

export type ScheduleMode = 'find_only' | 'apply'

export interface ScheduledRun {
  id: number
  started_at: string
  finished_at: string | null
  mode: ScheduleMode
  host: string
  exit_code: number | null
  found: number | null
  applied: number | null
  pending: number | null
  error: string | null
}

export interface ScheduleStatus {
  settings: { enabled: boolean; time: string; mode: ScheduleMode; host: string; host_set: boolean }
  last_run: ScheduledRun | null
}

export interface Summary {
  counts: Record<string, number>
  needs_match: number
  applied_today: number
}

export interface PostingRow {
  id: number
  title: string
  company: string
  location: string | null
  work_mode: string | null
  url: string | null
  posted_at: string | null
  created_at: string
  application_id: number | null
  application_status: string | null
  applied_at: string | null
  resolved_at: string | null
  job_description_name: string | null
}

export interface Statuses {
  statuses: string[]
  terminal: string[]
}

export type ProfileFields = Record<string, unknown>

export interface ProfileView {
  fields: ProfileFields
  missing_fields: MissingField[]
  revision: string
}

export type Settings = Record<string, Record<string, unknown>> & {
  modules: Record<string, boolean>
}

export interface SettingsFileView {
  settings: Settings
  revision: string
  path: string
}

export interface InboxUpload {
  path: string
  name: string
}

export interface ImportCandidate {
  path: string
  name: string
  sha256: string
}

export interface OnboardingStatus {
  profile_empty: boolean
  pending_imports: ImportCandidate[]
  dashboard_hint: string
  workspace: string
}

export type FactStatus = 'proposed' | 'accepted' | 'archived'

export interface ProfileFact {
  id: number
  slug: string | null
  company: string | null
  role: string | null
  project: string
  category: string
  action: string
  outcome: string | null
  metrics: string | null
  skills: string[]
  tools: string[]
  basis: 'stated' | 'inferred'
  confidence: 'low' | 'medium' | 'high' | null
  rationale: string | null
  status: FactStatus
  sort_order: number
  created_at: string
  updated_at: string
}

export interface ContactRow {
  id: number
  name: string
  role: string
  title: string | null
  company: string
  application_id: number | null
  application_company: string | null
  application_title: string | null
  profile_url: string | null
  email: string | null
  channel: string | null
  status: string
  relevance: string | null
  degree: number | null
  department: string | null
  team: string | null
  ties: ContactTie[]
  warmth: string
  created_at: string
  updated_at: string
  last_event_at: string | null
}

export interface ContactTie {
  id: number
  contact_id: number
  kind: string
  evidence: string
  via: string | null
  created_at: string
}

export interface ContactEvent {
  id: number
  contact_id: number
  kind: string
  channel: string | null
  body: string | null
  from_status: string | null
  to_status: string | null
  source: string
  occurred_at: string
  created_at: string
}

export interface ContactDetail extends Omit<ContactRow, 'last_event_at'> {
  events: ContactEvent[]
}

export interface ContactsResponse {
  accounts: Record<string, { setting: string; set: boolean }>
  contacts: ContactRow[]
  statuses: string[]
  roles: string[]
  channels: string[]
  orders: string[]
  warmths: string[]
  tie_kinds: string[]
}

export interface CreatedContact {
  id: number
  contact: ContactDetail
}

export type ApplicationContact = Omit<ContactRow, 'last_event_at' | 'application_company' | 'application_title' | 'ties' | 'warmth'>
