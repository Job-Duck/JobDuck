import type { SiteConfig } from '../engine/types'
import { CONTACT_FIELDS, EEO_FIELDS, FIELDS, gateStep, reviewStep } from './fields'

export const oldmill: SiteConfig = {
  id: 'oldmill',
  name: 'OldMill HR',
  kind: 'ats',
  tagline: 'Trusted Recruiting Software Since The Last Century',
  mimics: 'legacy ATS with a human check, a candidate account, a long multi-page application and a session that times '
    + 'out when left idle',
  flows: [
    {
      id: 'legacy',
      sessionTimeoutMinutes: 20,
      steps: [
        gateStep('human-check', 'Verify You Are Human'),
        gateStep('create-account', 'Register As A New Candidate'),
        { id: 'personal', title: 'Personal Information', kind: 'form', fields: CONTACT_FIELDS },
        {
          id: 'address', title: 'Address', kind: 'form',
          fields: [
            { id: 'street', label: 'Street Address', kind: 'text', required: true },
            FIELDS.city,
            { id: 'postalCode', label: 'Postal Code', kind: 'text', required: true },
            FIELDS.country,
          ],
        },
        {
          id: 'education', title: 'Education', kind: 'form',
          fields: [
            { id: 'institution', label: 'Institution', kind: 'text', required: true },
            {
              id: 'degree', label: 'Highest Degree', kind: 'select', required: true,
              options: ['High School', 'Associate', 'Bachelor', 'Master', 'Doctorate'],
            },
            { id: 'graduationYear', label: 'Graduation Year', kind: 'text' },
          ],
        },
        {
          id: 'work-history', title: 'Work History', kind: 'form',
          fields: [
            { id: 'lastEmployer', label: 'Most Recent Employer', kind: 'text', required: true },
            { id: 'lastTitle', label: 'Job Title', kind: 'text', required: true },
            { id: 'lastStart', label: 'Start Date', kind: 'date', required: true },
            { id: 'lastEnd', label: 'End Date', kind: 'date' },
          ],
        },
        { id: 'attachments', title: 'Attachments', kind: 'form', fields: [FIELDS.resume, FIELDS.coverLetter] },
        {
          id: 'questions', title: 'Job Questions', kind: 'form',
          fields: [FIELDS.workAuthorization, FIELDS.sponsorship, FIELDS.startDate],
        },
        { id: 'eeo', title: 'Equal Opportunity Information', kind: 'form', fields: EEO_FIELDS },
        { id: 'certification', title: 'Certification', kind: 'form', fields: [FIELDS.certify] },
        reviewStep('Submit Application'),
      ],
    },
  ],
  postings: ['olm-1', 'olm-2', 'olm-3', 'olm-4'],
}
