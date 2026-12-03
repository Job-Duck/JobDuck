import type { SiteConfig } from '../engine/types'
import { CONTACT_FIELDS, FIELDS, reviewStep } from './fields'

export const parsehire: SiteConfig = {
  id: 'parsehire',
  name: 'ParseHire',
  kind: 'ats',
  tagline: 'Drop Your Resume, We Fill In The Rest',
  mimics: 'single-page ATS that parses an uploaded resume into the form fields, then asks for links and additional '
    + 'information before a review',
  flows: [
    {
      id: 'apply',
      steps: [
        { id: 'upload', title: 'Autofill From Resume', kind: 'form', parsesResume: true, fields: [FIELDS.resume] },
        {
          id: 'details', title: 'Your Details', kind: 'form',
          fields: [
            ...CONTACT_FIELDS,
            FIELDS.city,
            FIELDS.headline,
            FIELDS.profileLink,
            FIELDS.portfolio,
            { id: 'additionalInfo', label: 'Additional Information', kind: 'textarea' },
          ],
        },
        reviewStep('Submit Application'),
      ],
    },
  ],
  postings: ['psh-1', 'psh-2', 'psh-3', 'psh-4'],
}
