import migration001 from '../db/migrations/001_init.sql' with { type: 'text' }
import migration002 from '../db/migrations/002_interview_stages.sql' with { type: 'text' }
import migration003 from '../db/migrations/003_profile_facts.sql' with { type: 'text' }
import migration004 from '../db/migrations/004_pending_status.sql' with { type: 'text' }
import migration005 from '../db/migrations/005_posting_fields.sql' with { type: 'text' }
import migration006 from '../db/migrations/006_event_dates.sql' with { type: 'text' }
import migration007 from '../db/migrations/007_follow_ups.sql' with { type: 'text' }
import migration008 from '../db/migrations/008_outcome_kinds.sql' with { type: 'text' }
import migration009 from '../db/migrations/009_scheduled_runs.sql' with { type: 'text' }
import migration010 from '../db/migrations/010_manual_applications.sql' with { type: 'text' }
import migration011 from '../db/migrations/011_drop_visa_transfer.sql' with { type: 'text' }
import migration012 from '../db/migrations/012_document_names.sql' with { type: 'text' }
import migration013 from '../db/migrations/013_application_match_salary.sql' with { type: 'text' }
import migration014 from '../db/migrations/014_cvs.sql' with { type: 'text' }
import migration015 from '../db/migrations/015_unrecorded_cv_default.sql' with { type: 'text' }
import migration016 from '../db/migrations/016_profile_skills.sql' with { type: 'text' }
import migration017 from '../db/migrations/017_poor_fit_reason.sql' with { type: 'text' }
import migration018 from '../db/migrations/018_fact_drafts.sql' with { type: 'text' }
import migration019 from '../db/migrations/019_contacts.sql' with { type: 'text' }
import migration020 from '../db/migrations/020_contact_ties.sql' with { type: 'text' }
import migration021 from '../db/migrations/021_contact_event_source.sql' with { type: 'text' }
import migration022 from '../db/migrations/022_cv_documents.sql' with { type: 'text' }
import migration023 from '../db/migrations/023_cv_approvals.sql' with { type: 'text' }
import migration024 from '../db/migrations/024_mail_sorts.sql' with { type: 'text' }
import migration025 from '../db/migrations/025_mail_threads.sql' with { type: 'text' }
import migration026 from '../db/migrations/026_reapply.sql' with { type: 'text' }
import migration027 from '../db/migrations/027_one_application_per_posting.sql' with { type: 'text' }
import migration028 from '../db/migrations/028_action_accounts.sql' with { type: 'text' }
import migration029 from '../db/migrations/029_mail_sort_account_outcome.sql' with { type: 'text' }
import migration030 from '../db/migrations/030_pending_blocker.sql' with { type: 'text' }
import migration031 from '../db/migrations/031_skill_since.sql' with { type: 'text' }
import migration032 from '../db/migrations/032_needs_you_mail.sql' with { type: 'text' }
import migration033 from '../db/migrations/033_mail_thread_untouched_sort.sql' with { type: 'text' }
import migration034 from '../db/migrations/034_mail_sort_window.sql' with { type: 'text' }
import skillApply from '../../../prompts/skills/jobduck-apply/SKILL.md' with { type: 'text' }
import skillApplyTriggers from '../../../prompts/skills/jobduck-apply/evals/triggers.json' with { type: 'text' }
import skillApplyFormQuestions from '../../../prompts/skills/jobduck-apply/references/form-questions.md' with { type: 'text' }
import skillApplyRecordingAPosting from '../../../prompts/skills/jobduck-apply/references/recording-a-posting.md' with { type: 'text' }
import skillApplySiteFlows from '../../../prompts/skills/jobduck-apply/references/site-flows.md' with { type: 'text' }
import skillApplyVerificationAndAccounts from '../../../prompts/skills/jobduck-apply/references/verification-and-accounts.md' with { type: 'text' }
import skillAugment from '../../../prompts/skills/jobduck-augment/SKILL.md' with { type: 'text' }
import skillAugmentTriggers from '../../../prompts/skills/jobduck-augment/evals/triggers.json' with { type: 'text' }
import skillAugmentFactFields from '../../../prompts/skills/jobduck-augment/references/fact-fields.md' with { type: 'text' }
import skillAugmentReview from '../../../prompts/skills/jobduck-augment/references/review.md' with { type: 'text' }
import skillCv from '../../../prompts/skills/jobduck-cv/SKILL.md' with { type: 'text' }
import skillCvTriggers from '../../../prompts/skills/jobduck-cv/evals/triggers.json' with { type: 'text' }
import skillCvFactsToBullets from '../../../prompts/skills/jobduck-cv/references/facts-to-bullets.md' with { type: 'text' }
import skillCvTailoring from '../../../prompts/skills/jobduck-cv/references/tailoring.md' with { type: 'text' }
import skillFind from '../../../prompts/skills/jobduck-find/SKILL.md' with { type: 'text' }
import skillFindTriggers from '../../../prompts/skills/jobduck-find/evals/triggers.json' with { type: 'text' }
import skillFindJobSites from '../../../prompts/skills/jobduck-find/references/job-sites.md' with { type: 'text' }
import skillFollowUp from '../../../prompts/skills/jobduck-follow-up/SKILL.md' with { type: 'text' }
import skillFollowUpTriggers from '../../../prompts/skills/jobduck-follow-up/evals/triggers.json' with { type: 'text' }
import skillFollowUpDraftingNotes from '../../../prompts/skills/jobduck-follow-up/references/drafting-notes.md' with { type: 'text' }
import skillFollowUpScheduledRun from '../../../prompts/skills/jobduck-follow-up/references/scheduled-run.md' with { type: 'text' }
import skillInterview from '../../../prompts/skills/jobduck-interview/SKILL.md' with { type: 'text' }
import skillInterviewTriggers from '../../../prompts/skills/jobduck-interview/evals/triggers.json' with { type: 'text' }
import skillInterviewPrepPack from '../../../prompts/skills/jobduck-interview/references/prep-pack.md' with { type: 'text' }
import skillInterviewRecordingOutcomes from '../../../prompts/skills/jobduck-interview/references/recording-outcomes.md' with { type: 'text' }
import skillInterviewMail from '../../../prompts/skills/jobduck-interview-mail/SKILL.md' with { type: 'text' }
import skillInterviewMailTriggers from '../../../prompts/skills/jobduck-interview-mail/evals/triggers.json' with { type: 'text' }
import skillInterviewMailRecordingRounds from '../../../prompts/skills/jobduck-interview-mail/references/recording-rounds.md' with { type: 'text' }
import skillInterviewMailThreadKinds from '../../../prompts/skills/jobduck-interview-mail/references/thread-kinds.md' with { type: 'text' }
import skillNetwork from '../../../prompts/skills/jobduck-network/SKILL.md' with { type: 'text' }
import skillNetworkTriggers from '../../../prompts/skills/jobduck-network/evals/triggers.json' with { type: 'text' }
import skillNetworkDraftingIntros from '../../../prompts/skills/jobduck-network/references/drafting-intros.md' with { type: 'text' }
import skillNetworkFindingPeople from '../../../prompts/skills/jobduck-network/references/finding-people.md' with { type: 'text' }
import skillNetworkReadingReplies from '../../../prompts/skills/jobduck-network/references/reading-replies.md' with { type: 'text' }
import skillNetworkSending from '../../../prompts/skills/jobduck-network/references/sending.md' with { type: 'text' }
import skillSetup from '../../../prompts/skills/jobduck-setup/SKILL.md' with { type: 'text' }
import skillSetupTriggers from '../../../prompts/skills/jobduck-setup/evals/triggers.json' with { type: 'text' }
import skillSetupModules from '../../../prompts/skills/jobduck-setup/references/modules.md' with { type: 'text' }
import skillSetupModulesInChat from '../../../prompts/skills/jobduck-setup/references/modules-in-chat.md' with { type: 'text' }
import skillSortMail from '../../../prompts/skills/jobduck-sort-mail/SKILL.md' with { type: 'text' }
import skillSortMailTriggers from '../../../prompts/skills/jobduck-sort-mail/evals/triggers.json' with { type: 'text' }
import skillSortMailMailHosts from '../../../prompts/skills/jobduck-sort-mail/references/mail-hosts.md' with { type: 'text' }
import skillTrack from '../../../prompts/skills/jobduck-track/SKILL.md' with { type: 'text' }
import skillTrackTriggers from '../../../prompts/skills/jobduck-track/evals/triggers.json' with { type: 'text' }
import skillTrackImport from '../../../prompts/skills/jobduck-track/references/import.md' with { type: 'text' }
import skillTrackNeedsAMatch from '../../../prompts/skills/jobduck-track/references/needs-a-match.md' with { type: 'text' }
import templateAgents from '../../../prompts/rules/AGENTS.md' with { type: 'text' }
import templateSettings from '../../../templates/settings.toml' with { type: 'text' }
import shippedTextHashes from './shipped-texts.json'

export const SKILL_FILE = 'SKILL.md'
export const SKILL_EVALS_DIR = 'evals'

/** A `.json` text import is the file's text at runtime, though TypeScript types it as the parsed value. */
function jsonText(imported: unknown): string {
  if (typeof imported !== 'string') throw new Error('a skill eval file must be imported with { type: \'text\' }')
  return imported
}

/** Skill folder name to every file in it, keyed by its path relative to the folder with `/` separators. */
export const SKILLS: Record<string, Record<string, string>> = {
  'jobduck-apply': {
    [SKILL_FILE]: skillApply,
    'references/form-questions.md': skillApplyFormQuestions,
    'references/recording-a-posting.md': skillApplyRecordingAPosting,
    'references/site-flows.md': skillApplySiteFlows,
    'references/verification-and-accounts.md': skillApplyVerificationAndAccounts,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillApplyTriggers),
  },
  'jobduck-augment': {
    [SKILL_FILE]: skillAugment,
    'references/fact-fields.md': skillAugmentFactFields,
    'references/review.md': skillAugmentReview,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillAugmentTriggers),
  },
  'jobduck-cv': {
    [SKILL_FILE]: skillCv,
    'references/facts-to-bullets.md': skillCvFactsToBullets,
    'references/tailoring.md': skillCvTailoring,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillCvTriggers),
  },
  'jobduck-find': {
    [SKILL_FILE]: skillFind,
    'references/job-sites.md': skillFindJobSites,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillFindTriggers),
  },
  'jobduck-follow-up': {
    [SKILL_FILE]: skillFollowUp,
    'references/drafting-notes.md': skillFollowUpDraftingNotes,
    'references/scheduled-run.md': skillFollowUpScheduledRun,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillFollowUpTriggers),
  },
  'jobduck-interview': {
    [SKILL_FILE]: skillInterview,
    'references/prep-pack.md': skillInterviewPrepPack,
    'references/recording-outcomes.md': skillInterviewRecordingOutcomes,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillInterviewTriggers),
  },
  'jobduck-interview-mail': {
    [SKILL_FILE]: skillInterviewMail,
    'references/recording-rounds.md': skillInterviewMailRecordingRounds,
    'references/thread-kinds.md': skillInterviewMailThreadKinds,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillInterviewMailTriggers),
  },
  'jobduck-network': {
    [SKILL_FILE]: skillNetwork,
    'references/drafting-intros.md': skillNetworkDraftingIntros,
    'references/finding-people.md': skillNetworkFindingPeople,
    'references/reading-replies.md': skillNetworkReadingReplies,
    'references/sending.md': skillNetworkSending,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillNetworkTriggers),
  },
  'jobduck-setup': {
    [SKILL_FILE]: skillSetup,
    'references/modules.md': skillSetupModules,
    'references/modules-in-chat.md': skillSetupModulesInChat,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillSetupTriggers),
  },
  'jobduck-sort-mail': {
    [SKILL_FILE]: skillSortMail,
    'references/mail-hosts.md': skillSortMailMailHosts,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillSortMailTriggers),
  },
  'jobduck-track': {
    [SKILL_FILE]: skillTrack,
    'references/import.md': skillTrackImport,
    'references/needs-a-match.md': skillTrackNeedsAMatch,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillTrackTriggers),
  },
}

export const TEMPLATES: Record<string, string> = {
  'AGENTS.md': templateAgents,
  'settings.toml': templateSettings,
}

/** SHA-256 of every managed text an earlier build shipped, by key; generated by `bun run shipped-texts`. */
export const SHIPPED_TEXT_HASHES: unknown = shippedTextHashes

export const MIGRATIONS: { name: string; sql: string }[] = [
  { name: '001_init.sql', sql: migration001 },
  { name: '002_interview_stages.sql', sql: migration002 },
  { name: '003_profile_facts.sql', sql: migration003 },
  { name: '004_pending_status.sql', sql: migration004 },
  { name: '005_posting_fields.sql', sql: migration005 },
  { name: '006_event_dates.sql', sql: migration006 },
  { name: '007_follow_ups.sql', sql: migration007 },
  { name: '008_outcome_kinds.sql', sql: migration008 },
  { name: '009_scheduled_runs.sql', sql: migration009 },
  { name: '010_manual_applications.sql', sql: migration010 },
  { name: '011_drop_visa_transfer.sql', sql: migration011 },
  { name: '012_document_names.sql', sql: migration012 },
  { name: '013_application_match_salary.sql', sql: migration013 },
  { name: '014_cvs.sql', sql: migration014 },
  { name: '015_unrecorded_cv_default.sql', sql: migration015 },
  { name: '016_profile_skills.sql', sql: migration016 },
  { name: '017_poor_fit_reason.sql', sql: migration017 },
  { name: '018_fact_drafts.sql', sql: migration018 },
  { name: '019_contacts.sql', sql: migration019 },
  { name: '020_contact_ties.sql', sql: migration020 },
  { name: '021_contact_event_source.sql', sql: migration021 },
  { name: '022_cv_documents.sql', sql: migration022 },
  { name: '023_cv_approvals.sql', sql: migration023 },
  { name: '024_mail_sorts.sql', sql: migration024 },
  { name: '025_mail_threads.sql', sql: migration025 },
  { name: '026_reapply.sql', sql: migration026 },
  { name: '027_one_application_per_posting.sql', sql: migration027 },
  { name: '028_action_accounts.sql', sql: migration028 },
  { name: '029_mail_sort_account_outcome.sql', sql: migration029 },
  { name: '030_pending_blocker.sql', sql: migration030 },
  { name: '031_skill_since.sql', sql: migration031 },
  { name: '032_needs_you_mail.sql', sql: migration032 },
  { name: '033_mail_thread_untouched_sort.sql', sql: migration033 },
  { name: '034_mail_sort_window.sql', sql: migration034 },
]
