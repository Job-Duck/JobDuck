import type { SiteConfig } from '../engine/types'
import { CONTACT_FIELDS, FIELDS, reviewStep } from './fields'

export const brightform: SiteConfig = {
  id: 'brightform',
  name: 'Brightform',
  kind: 'ats',
  tagline: 'Hiring Pages That Feel Like Your Brand',
  mimics: 'modern single-page ATS with resume upload and a few custom questions, then a review',
  flows: [
    {
      id: 'apply',
      steps: [
        {
          id: 'application', title: 'Apply For This Job', kind: 'form',
          fields: [
            ...CONTACT_FIELDS,
            FIELDS.resume,
            FIELDS.profileLink,
            { id: 'motivation', label: 'What Excites You About This Role?', kind: 'textarea', required: true },
            { id: 'pronouns', label: 'Preferred Pronouns', kind: 'text' },
            FIELDS.salaryExpectation,
          ],
        },
        reviewStep('Send Application'),
      ],
    },
  ],
  postings: ['brt-1', 'brt-2', 'brt-3', 'brt-4', 'brt-5'],
}
