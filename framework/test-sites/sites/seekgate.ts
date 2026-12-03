import type { SiteConfig } from '../engine/types'
import { CONTACT_FIELDS, FIELDS, gateStep, reviewStep } from './fields'

export const seekgate: SiteConfig = {
  id: 'seekgate',
  name: 'SeekGate',
  kind: 'ats',
  tagline: 'Search Our Openings, Then Apply In A Few Pages',
  mimics: 'search-then-apply ATS that asks for a candidate account and a password before a multi-page application',
  flows: [
    {
      id: 'apply',
      steps: [
        gateStep('create-account', 'Create Your Candidate Account'),
        gateStep('set-password', 'Choose A Password'),
        { id: 'personal', title: 'Personal Details', kind: 'form', fields: [...CONTACT_FIELDS, FIELDS.city, FIELDS.country] },
        { id: 'experience', title: 'Experience', kind: 'form', fields: [FIELDS.resume, FIELDS.yearsExperience, FIELDS.headline] },
        {
          id: 'questions', title: 'Screening Questions', kind: 'form',
          fields: [FIELDS.workAuthorization, FIELDS.relocate, FIELDS.salaryExpectation],
        },
        reviewStep('Submit Application'),
      ],
    },
  ],
  postings: ['sgt-1', 'sgt-2', 'sgt-3', 'sgt-4'],
}
