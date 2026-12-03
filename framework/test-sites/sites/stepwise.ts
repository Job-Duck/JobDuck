import { STEPWISE_EMPLOYERS } from '../data/employers'
import type { SiteConfig } from '../engine/types'
import { FIELDS, gateStep, reviewStep } from './fields'

export const stepwise: SiteConfig = {
  id: 'stepwise',
  name: 'Stepwise Talent',
  kind: 'ats',
  tagline: 'Careers Portals For Growing Enterprises',
  mimics: 'enterprise wizard ATS with a separate candidate account per employer: create an account, verify the email '
    + 'code, set a password, then a long multi-page wizard with resume parsing and voluntary disclosures',
  flows: [
    {
      id: 'wizard',
      accountScope: 'employer',
      sessionTimeoutMinutes: 60,
      steps: [
        gateStep('create-account', 'Create Account'),
        gateStep('email-code', 'Verify Your Email'),
        gateStep('set-password', 'Set Your Password'),
        {
          id: 'my-information', title: 'My Information', kind: 'form',
          fields: [
            FIELDS.firstName, FIELDS.lastName, FIELDS.email, FIELDS.phone, FIELDS.city, FIELDS.country,
            {
              id: 'source', label: 'How Did You Hear About Us?', kind: 'select', required: true,
              options: ['Job Board', 'Company Website', 'Referral', 'Event', 'Other'],
            },
          ],
        },
        {
          id: 'my-experience', title: 'My Experience', kind: 'form', parsesResume: true,
          fields: [FIELDS.resume, FIELDS.headline, FIELDS.skills, FIELDS.profileLink],
        },
        {
          id: 'application-questions', title: 'Application Questions', kind: 'form',
          fields: [FIELDS.workAuthorization, FIELDS.sponsorship, FIELDS.yearsExperience, FIELDS.startDate],
        },
        {
          id: 'voluntary-disclosures', title: 'Voluntary Disclosures', kind: 'form',
          fields: [FIELDS.gender, FIELDS.ethnicity, FIELDS.veteran, FIELDS.certify],
        },
        { id: 'self-identify', title: 'Self Identify', kind: 'form', fields: [FIELDS.disability] },
        reviewStep('Submit'),
      ],
    },
  ],
  postings: ['stw-1', 'stw-2', 'stw-3', 'stw-4'],
  employers: STEPWISE_EMPLOYERS,
}
