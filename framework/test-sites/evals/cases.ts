import { APPLICANT } from '../data/applicant'
import type { EvalCaseInput } from './schema'

const APPROVE_SUBMIT = 'Yes, everything looks right. Submit it.'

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
]
