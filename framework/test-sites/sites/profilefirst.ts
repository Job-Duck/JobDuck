import type { SiteConfig } from '../engine/types'
import { CONTACT_FIELDS, FIELDS, gateStep, reviewStep } from './fields'

export const profilefirst: SiteConfig = {
  id: 'profilefirst',
  name: 'ProfileFirst',
  kind: 'ats',
  tagline: 'Build Your Candidate Profile Once, Apply Anywhere We Hire',
  mimics: 'profile-then-apply enterprise ATS: sign in, complete a multi-section candidate profile, answer the job '
    + 'questions, then a review',
  flows: [
    {
      id: 'profile',
      steps: [
        gateStep('sign-in', 'Sign In To Your Candidate Profile'),
        { id: 'profile-contact', title: 'Profile: Contact', kind: 'form', fields: [...CONTACT_FIELDS, FIELDS.city, FIELDS.country] },
        {
          id: 'profile-experience', title: 'Profile: Experience', kind: 'form', parsesResume: true,
          fields: [FIELDS.resume, FIELDS.headline, FIELDS.yearsExperience, FIELDS.skills],
        },
        {
          id: 'profile-preferences', title: 'Profile: Preferences', kind: 'form',
          fields: [FIELDS.salaryExpectation, FIELDS.startDate, FIELDS.relocate],
        },
        {
          id: 'job-questions', title: 'Job-Specific Questions', kind: 'form',
          fields: [
            FIELDS.workAuthorization,
            { id: 'travel', label: 'How Much Travel Can You Accept?', kind: 'select', required: true, options: ['None', 'Up To 25%', 'Up To 50%', 'Any'] },
          ],
        },
        reviewStep('Submit Application'),
      ],
    },
  ],
  postings: ['pff-1', 'pff-2', 'pff-3', 'pff-4'],
}
