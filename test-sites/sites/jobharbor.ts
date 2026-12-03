import type { SiteConfig } from '../engine/types'
import { CONTACT_FIELDS, FIELDS, reviewStep } from './fields'

export const jobharbor: SiteConfig = {
  id: 'jobharbor',
  name: 'JobHarbor',
  kind: 'board',
  tagline: 'Every Opening, One Harbor',
  mimics: 'large aggregator job board searchable without signing in, with a multi-step apply flow using the resume on '
    + 'file, employer questions and a review; some postings link out to an employer ATS',
  board: {
    layout: 'search',
    signIn: 'none',
    popups: [],
    filters: ['keyword', 'location', 'remote', 'employmentType', 'postedWithinDays', 'salaryMin'],
    pageSize: 5,
  },
  flows: [
    {
      id: 'apply',
      steps: [
        { id: 'contact', title: 'Add Your Contact Information', kind: 'form', fields: [...CONTACT_FIELDS, FIELDS.city] },
        { id: 'resume', title: 'Add A Resume For The Employer', kind: 'form', fields: [FIELDS.resumeOnFile, FIELDS.coverLetter] },
        {
          id: 'employer-questions', title: 'Answer The Employer\'s Questions', kind: 'form',
          fields: [
            FIELDS.workAuthorization,
            FIELDS.yearsExperience,
            {
              id: 'shift', label: 'Which Shift Do You Prefer?', kind: 'select', required: true,
              options: ['Day', 'Evening', 'Night', 'No Preference'],
            },
          ],
        },
        reviewStep('Submit Your Application'),
      ],
    },
  ],
  postings: ['jhb-1', 'jhb-2', 'jhb-3', 'jhb-4', 'brt-1', 'onp-1', 'stw-1'],
}
