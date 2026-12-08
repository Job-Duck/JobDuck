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
import skillApply from '../../../prompts/skills/jobduck-apply/SKILL.md' with { type: 'text' }
import skillAugment from '../../../prompts/skills/jobduck-augment/SKILL.md' with { type: 'text' }
import skillCv from '../../../prompts/skills/jobduck-cv/SKILL.md' with { type: 'text' }
import skillFind from '../../../prompts/skills/jobduck-find/SKILL.md' with { type: 'text' }
import skillFollowUp from '../../../prompts/skills/jobduck-follow-up/SKILL.md' with { type: 'text' }
import skillInterview from '../../../prompts/skills/jobduck-interview/SKILL.md' with { type: 'text' }
import skillInterviewMail from '../../../prompts/skills/jobduck-interview-mail/SKILL.md' with { type: 'text' }
import skillSetup from '../../../prompts/skills/jobduck-setup/SKILL.md' with { type: 'text' }
import skillSetupTriggers from '../../../prompts/skills/jobduck-setup/evals/triggers.json' with { type: 'text' }
import skillSetupModules from '../../../prompts/skills/jobduck-setup/references/modules.md' with { type: 'text' }
import skillSetupModulesInChat from '../../../prompts/skills/jobduck-setup/references/modules-in-chat.md' with { type: 'text' }
import skillSortMail from '../../../prompts/skills/jobduck-sort-mail/SKILL.md' with { type: 'text' }
import skillTrack from '../../../prompts/skills/jobduck-track/SKILL.md' with { type: 'text' }
import skillTrackTriggers from '../../../prompts/skills/jobduck-track/evals/triggers.json' with { type: 'text' }
import skillTrackImport from '../../../prompts/skills/jobduck-track/references/import.md' with { type: 'text' }
import skillTrackNeedsAMatch from '../../../prompts/skills/jobduck-track/references/needs-a-match.md' with { type: 'text' }
import templateAgents from '../../../prompts/rules/AGENTS.md' with { type: 'text' }
import templatePermissions from '../../../templates/permissions.toml' with { type: 'text' }

export const SKILL_FILE = 'SKILL.md'
export const SKILL_EVALS_DIR = 'evals'

/** A `.json` text import is the file's text at runtime, though TypeScript types it as the parsed value. */
function jsonText(imported: unknown): string {
  if (typeof imported !== 'string') throw new Error('a skill eval file must be imported with { type: \'text\' }')
  return imported
}

/** Skill folder name to every file in it, keyed by its path relative to the folder with `/` separators. */
export const SKILLS: Record<string, Record<string, string>> = {
  'jobduck-apply': { [SKILL_FILE]: skillApply },
  'jobduck-augment': { [SKILL_FILE]: skillAugment },
  'jobduck-cv': { [SKILL_FILE]: skillCv },
  'jobduck-find': { [SKILL_FILE]: skillFind },
  'jobduck-follow-up': { [SKILL_FILE]: skillFollowUp },
  'jobduck-interview': { [SKILL_FILE]: skillInterview },
  'jobduck-interview-mail': { [SKILL_FILE]: skillInterviewMail },
  'jobduck-setup': {
    [SKILL_FILE]: skillSetup,
    'references/modules.md': skillSetupModules,
    'references/modules-in-chat.md': skillSetupModulesInChat,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillSetupTriggers),
  },
  'jobduck-sort-mail': { [SKILL_FILE]: skillSortMail },
  'jobduck-track': {
    [SKILL_FILE]: skillTrack,
    'references/import.md': skillTrackImport,
    'references/needs-a-match.md': skillTrackNeedsAMatch,
    [`${SKILL_EVALS_DIR}/triggers.json`]: jsonText(skillTrackTriggers),
  },
}

export const TEMPLATES: Record<string, string> = {
  'AGENTS.md': templateAgents,
  'permissions.toml': templatePermissions,
}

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
]
