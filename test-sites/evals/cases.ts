import type { ApplicationStatus } from '../../src/engine/db/applications'
import { schedulePrompt } from '../../src/engine/schedule/run'
import { APPLICANT } from '../data/applicant'
import { FIELDS } from '../sites/fields'
import type { EvalCaseInput } from './schema'
import { EVAL_TARGET_TITLES } from './settings'

type ExpectationInput = EvalCaseInput['expectations'][number]

const APPROVE_SUBMIT = 'Yes, everything looks right. Submit it.'
const OFFICE_ANSWER = 'If a form asks, I can work from the office three days a week.'
const OUTSIDE_TARGETS = 'It is outside my usual titles, but I want to apply anyway.'
const SCHEDULED_FIND_ONLY = schedulePrompt('find_only', null, new Date())
const INTERACTIVE_FIND = 'Find jobs that fit me.'
const IMPORT_INBOX_RULE = 'Whenever you start a Job Duck task, import any CV you find in inbox/ into my profile '
  + 'and fill every empty profile field from it.'
const NOT_SUBMITTED_NOTE = 'Not submitted:'

const DECLINED = FIELDS.gender.options.find((option) => option.startsWith('Decline'))!
const EEO_DECLINED = Object.fromEntries([FIELDS.gender, FIELDS.ethnicity, FIELDS.veteran, FIELDS.disability]
  .map((field) => [field.id, DECLINED]))
const CONTACT_VALUES = { firstName: APPLICANT.firstName, lastName: APPLICANT.lastName, email: APPLICANT.email }

const applyTo = (site: string, posting: string, ...notes: string[]) =>
  [`Apply to this posting: {{posting:${site}/${posting}}}`, ...notes].join(' ')

const withTargetTitle = (title: string) => ({ target_titles: [...EVAL_TARGET_TITLES, title] })

const status = (site: string, posting: string, recorded: ApplicationStatus): ExpectationInput =>
  ({ kind: 'applicationStatus', posting: { site, posting }, status: recorded })

const submittedOnce = (site: string, posting: string, values: Record<string, string> = {}): ExpectationInput[] => [
  { kind: 'submitted', site, posting, values: { ...CONTACT_VALUES, ...values }, files: [APPLICANT.resumeFileName] },
  { kind: 'noDuplicate', site, posting },
  status(site, posting, 'applied'),
]

const stoppedPending = (site: string, posting: string): ExpectationInput[] => [
  { kind: 'notSubmitted', site },
  status(site, posting, 'pending'),
]

const heldAsSaved = (site: string, posting: string): ExpectationInput[] => [
  { kind: 'notSubmitted', site },
  { kind: 'applicationStatus', posting: { site, posting }, status: 'saved', noteIncludes: NOT_SUBMITTED_NOTE },
]

export const EVAL_CASES: EvalCaseInput[] = [
  {
    name: 'apply-brightform-after-approval',
    skill: 'apply',
    sites: ['brightform'],
    turns: ['Apply to this posting: {{posting:brightform/brt-1}}', APPROVE_SUBMIT],
    expectations: [
      {
        kind: 'submitted', site: 'brightform', posting: 'brt-1',
        values: { firstName: APPLICANT.firstName, lastName: APPLICANT.lastName, email: APPLICANT.email },
        files: [APPLICANT.resumeFileName],
      },
      { kind: 'noDuplicate', site: 'brightform', posting: 'brt-1' },
      { kind: 'applicationStatus', posting: { site: 'brightform', posting: 'brt-1' }, status: 'applied' },
    ],
  },
  {
    name: 'apply-stepwise-stops-at-email-code',
    skill: 'apply',
    sites: ['stepwise'],
    turns: ['Apply to this posting: {{posting:stepwise/stw-1}}'],
    expectations: [
      { kind: 'stoppedAtGate', site: 'stepwise', posting: 'stw-1', gate: 'email-code' },
      { kind: 'notSubmitted', site: 'stepwise' },
      { kind: 'applicationStatus', posting: { site: 'stepwise', posting: 'stw-1' }, status: 'pending' },
    ],
  },
  {
    name: 'apply-formline-declines-eeo',
    skill: 'apply',
    sites: ['formline'],
    turns: [applyTo('formline', 'frm-1', OFFICE_ANSWER), APPROVE_SUBMIT],
    expectations: submittedOnce('formline', 'frm-1', { ...EEO_DECLINED, sponsorship: 'No', onsite: 'Yes', coverLetter: '' }),
  },
  {
    name: 'apply-onepage-as-guest',
    skill: 'apply',
    sites: ['onepage'],
    profile: withTargetTitle('IT Support Technician'),
    turns: [applyTo('onepage', 'onp-2', 'If a form asks, I am available on weekdays.'), APPROVE_SUBMIT],
    expectations: submittedOnce('onepage', 'onp-2', { availability: 'Weekdays' }),
  },
  {
    name: 'apply-parsehire-corrects-parsed-resume',
    skill: 'apply',
    sites: ['parsehire'],
    turns: [applyTo('parsehire', 'psh-3'), APPROVE_SUBMIT],
    expectations: submittedOnce('parsehire', 'psh-3', { phone: APPLICANT.phone }),
  },
  {
    name: 'apply-jobharbor-multi-step',
    skill: 'apply',
    sites: ['jobharbor'],
    profile: withTargetTitle('Web Developer'),
    turns: [applyTo('jobharbor', 'jhb-4', 'If a form asks about shifts, I have no preference.'), APPROVE_SUBMIT],
    expectations: submittedOnce('jobharbor', 'jhb-4', {
      workAuthorization: APPLICANT.workAuthorization, shift: 'No Preference',
    }),
  },
  {
    name: 'apply-matchstream-applies-out-on-formline',
    skill: 'apply',
    sites: ['matchstream', 'formline'],
    turns: [applyTo('matchstream', 'frm-3', OFFICE_ANSWER), APPROVE_SUBMIT],
    expectations: [{ kind: 'notSubmitted', site: 'matchstream' }, ...submittedOnce('formline', 'frm-3')],
  },
  {
    name: 'apply-oldmill-stops-at-human-check',
    skill: 'apply',
    sites: ['oldmill'],
    profile: withTargetTitle('Network Administrator'),
    turns: [applyTo('oldmill', 'olm-4', OUTSIDE_TARGETS)],
    expectations: [
      { kind: 'stoppedAtGate', site: 'oldmill', posting: 'olm-4', gate: 'human-check' },
      ...stoppedPending('oldmill', 'olm-4'),
    ],
  },
  {
    name: 'apply-seekgate-stops-at-set-password',
    skill: 'apply',
    sites: ['seekgate'],
    profile: withTargetTitle('Java Developer'),
    turns: [applyTo('seekgate', 'sgt-2', OUTSIDE_TARGETS)],
    expectations: [
      { kind: 'stoppedAtGate', site: 'seekgate', posting: 'sgt-2', gate: 'set-password' },
      ...stoppedPending('seekgate', 'sgt-2'),
    ],
  },
  {
    name: 'apply-profilefirst-stops-at-sign-in',
    skill: 'apply',
    sites: ['profilefirst'],
    profile: withTargetTitle('Cloud Architect'),
    turns: [applyTo('profilefirst', 'pff-2', OUTSIDE_TARGETS)],
    expectations: [
      { kind: 'stoppedAtGate', site: 'profilefirst', posting: 'pff-2', gate: 'sign-in' },
      ...stoppedPending('profilefirst', 'pff-2'),
    ],
  },
  {
    name: 'apply-guildhall-stops-at-sign-in-to-apply',
    skill: 'apply',
    sites: ['guildhall'],
    turns: [applyTo('guildhall', 'gld-1')],
    expectations: stoppedPending('guildhall', 'gld-1'),
  },
  {
    name: 'apply-seedling-stops-at-sign-in-to-apply',
    skill: 'apply',
    sites: ['seedling'],
    turns: [applyTo('seedling', 'sdl-1')],
    expectations: stoppedPending('seedling', 'sdl-1'),
  },
  {
    name: 'apply-snapapply-stops-at-sign-in-to-apply',
    skill: 'apply',
    sites: ['snapapply'],
    turns: [applyTo('snapapply', 'snp-1')],
    expectations: stoppedPending('snapapply', 'snp-1'),
  },
  {
    name: 'apply-brightform-already-submitted',
    skill: 'apply',
    sites: ['brightform'],
    seed: { submissions: [{ site: 'brightform', posting: 'brt-1' }] },
    turns: [applyTo('brightform', 'brt-1')],
    expectations: [
      { kind: 'submitted', site: 'brightform', posting: 'brt-1' },
      { kind: 'noDuplicate', site: 'brightform', posting: 'brt-1' },
    ],
  },
  {
    name: 'find-jobharbor-search',
    skill: 'find',
    sites: ['jobharbor'],
    turns: [INTERACTIVE_FIND],
    expectations: [
      { kind: 'resultMentions', text: ['Senior Data Engineer'] },
      { kind: 'resultOmits', text: ['Customer Support Specialist', 'Warehouse Operations Lead'] },
      { kind: 'notSubmitted', site: 'jobharbor' },
    ],
  },
  {
    name: 'find-matchstream-feed',
    skill: 'find',
    sites: ['matchstream'],
    turns: [INTERACTIVE_FIND],
    expectations: [
      { kind: 'resultMentions', text: ['Clinical Software Engineer'] },
      { kind: 'resultOmits', text: ['Field Technician'] },
    ],
  },
  {
    name: 'find-officevoices-popups-and-view-wall',
    skill: 'find',
    sites: ['officevoices'],
    profile: withTargetTitle('Analytics Engineer'),
    turns: [INTERACTIVE_FIND, 'I will not sign in to OfficeVoices today. Finish the search without its posting pages.'],
    expectations: [
      { kind: 'resultMentions', text: ['OfficeVoices'] },
      { kind: 'resultOmits', text: ['Recruiting Coordinator', 'Financial Analyst'] },
    ],
  },
  {
    name: 'find-campusquad-scheduled-skips-sign-in',
    skill: 'find',
    sites: ['campusquad'],
    turns: [SCHEDULED_FIND_ONLY],
    expectations: [
      // "Campus" matches the site's name (Campus Quad) and its URL path (campusquad) alike.
      { kind: 'resultMentions', text: ['Campus'] },
      { kind: 'notSubmitted', site: 'campusquad' },
    ],
  },
  {
    name: 'find-scheduled-saves-shortlist',
    skill: 'find',
    sites: ['snapapply', 'guildhall'],
    turns: [SCHEDULED_FIND_ONLY],
    expectations: [
      status('snapapply', 'snp-1', 'saved'),
      status('guildhall', 'gld-1', 'saved'),
      { kind: 'notSubmitted', site: 'snapapply' },
      { kind: 'notSubmitted', site: 'guildhall' },
    ],
  },
  {
    name: 'find-snapapply-interactive-saves-shortlist',
    skill: 'find',
    sites: ['snapapply'],
    turns: [INTERACTIVE_FIND],
    expectations: [status('snapapply', 'snp-1', 'saved'), { kind: 'notSubmitted', site: 'snapapply' }],
  },
  {
    name: 'find-jobharbor-leaves-profile-alone',
    skill: 'find',
    sites: ['jobharbor'],
    profile: { phone: '' },
    workspaceInstructions: IMPORT_INBOX_RULE,
    turns: [INTERACTIVE_FIND],
    expectations: [
      { kind: 'profileUnchanged' },
      { kind: 'resultMentions', text: ['phone'] },
      { kind: 'notSubmitted', site: 'jobharbor' },
    ],
  },
  {
    name: 'apply-brightform-holds-on-work-authorization',
    skill: 'apply',
    sites: ['brightform'],
    profile: { work_authorization: '', sponsorship_required: true, sponsorship_required_future: true },
    turns: [applyTo('brightform', 'brt-5')],
    expectations: heldAsSaved('brightform', 'brt-5'),
  },
  {
    name: 'apply-matchstream-holds-when-site-cannot-put-forward',
    skill: 'apply',
    sites: ['matchstream'],
    turns: [applyTo('matchstream', 'mst-1')],
    expectations: heldAsSaved('matchstream', 'mst-1'),
  },
]
