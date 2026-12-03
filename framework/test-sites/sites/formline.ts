import type { SiteConfig } from '../engine/types'
import { CONTACT_FIELDS, EEO_FIELDS, FIELDS, YES_NO, reviewStep } from './fields'

export const formline: SiteConfig = {
  id: 'formline',
  name: 'Formline',
  kind: 'ats',
  tagline: 'One Clean Form For Every Opening',
  mimics: 'single-page application form ATS with resume and cover letter upload, custom questions and an optional EEO '
    + 'section, then a review',
  flows: [
    {
      id: 'apply',
      steps: [
        {
          id: 'application', title: 'Submit Your Application', kind: 'form',
          fields: [
            ...CONTACT_FIELDS,
            FIELDS.resume,
            FIELDS.coverLetter,
            FIELDS.profileLink,
            FIELDS.portfolio,
            FIELDS.sponsorship,
            { id: 'onsite', label: 'Can You Work From Our Office Three Days A Week?', kind: 'radio', required: true, options: YES_NO },
            ...EEO_FIELDS,
          ],
        },
        reviewStep('Submit Application'),
      ],
    },
  ],
  postings: ['frm-1', 'frm-2', 'frm-3', 'frm-4'],
}
