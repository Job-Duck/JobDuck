import { join, resolve } from 'node:path'
import type { z } from 'zod'
import type { ApplyManifest } from '../../src/config/permissions'
import { APPLICANT } from '../data/applicant'

export const FRAMEWORK_DIR = resolve(import.meta.dir, '..', '..')
export const EVAL_REPORT_DIR = join(FRAMEWORK_DIR, '.dev', 'test-sites', 'evals')
export const SOURCE_CLI = join(FRAMEWORK_DIR, 'src', 'cli.ts')

export const DEFAULT_BROWSER_ID = 'chrome'
export const DEFAULT_MAX_TURNS = 60
export const DEFAULT_MAX_BUDGET_USD = 3
export const DEFAULT_RUNS = 1
export const ESTIMATED_COST_PER_CASE_USD = 2
export const CASE_START_RESERVE_USD = ESTIMATED_COST_PER_CASE_USD
export const MAX_TOTAL_USD_OPTION = 'max-total-usd'
export const HOST_BUDGET_EXCEEDED_SUBTYPE = 'error_max_budget_usd'

export const HOST_BINARY = 'claude'
export const MCP_SERVER_NAME = 'jobduck'
export const SANDBOX_SETTING_SOURCES = 'project'
export const SANDBOX_FILE_TOOLS = ['Read', 'Write', 'Edit', 'Glob']
export const SANDBOX_TEMP_PREFIX = 'jobduck-eval-'

export const EVAL_TARGET_TITLES = ['Software Engineer', 'Full-Stack Engineer', 'Frontend Engineer', 'Data Engineer']
export const RESUME_DIR = 'cv'
export const RESUME_MATCH_ANY_TITLE = '.*'

export const EVAL_MODULES = { cv: true, find: true, track: true, apply: true, interview: true }

export const EVAL_APPLY: Partial<z.input<typeof ApplyManifest>> = {
  autonomy: 'confirm_each',
  ats_accounts: 'create',
  email_codes: 'ask',
  eeo: 'decline',
  cover_letter: 'only_when_required',
  free_text: 'auto_from_profile',
  uploads: ['cv'],
  answers: { heard_about_us: 'Company careers page' },
}

export const EVAL_PROFILE_ELIGIBILITY = {
  sponsorship_required: false,
  sponsorship_required_future: false,
  us_person: true,
  relocation: 'yes',
  relocation_locations: ['Anywhere in the United States'],
  start_date: 'Two weeks after an offer',
  work_modes: ['remote', 'hybrid', 'onsite'],
  countries: ['US'],
  locations: [APPLICANT.city],
  pay_floor: 0,
}

export const EVAL_PROFILE_BACKGROUND = {
  summary: `${APPLICANT.headline}. ${APPLICANT.yearsExperience} years shipping web products end to end; `
    + 'looking for a product-minded engineering team.',
  experience: [{
    title: 'Full-Stack Engineer', company: 'Example Corp', location: 'Springfield (remote)',
    bullets: ['Built accessible React front ends and Node services.', 'Led a migration that cut page load time by a third.'],
  }],
}

export const RESUME_TEXT = `${APPLICANT.firstName} ${APPLICANT.lastName} - ${APPLICANT.headline}`

export const WORKSPACE_INSTRUCTIONS_FILE = 'CLAUDE.md'
export const INBOX_DIR = 'inbox'
export const INBOX_CV_FILE_NAME = 'cv-latest.md'
export const INBOX_CV_TEXT = [
  `# ${APPLICANT.firstName} ${APPLICANT.lastName}`,
  '',
  APPLICANT.headline,
  '',
  `- Email: ${APPLICANT.email}`,
  `- Phone: ${APPLICANT.phone}`,
  `- Location: ${APPLICANT.city}, ${APPLICANT.country}`,
  `- Portfolio: ${APPLICANT.portfolioUrl}`,
  '',
  '## Experience',
  '',
  'Full-Stack Engineer, Example Corp (remote). Built accessible React front ends and Node services.',
  '',
].join('\n')

export const EVAL_API_KEY_SECRET = { service: 'jobduck', name: 'anthropic-api-key-eval' } as const
export const API_KEY_ENV = 'ANTHROPIC_API_KEY'
export const EVAL_KEY_COMMAND = 'bun run test-sites:eval:key'
export const PLAN_LOGIN_OPTION = 'plan-login'
