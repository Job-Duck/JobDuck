import type { FieldSpec, SiteConfig } from '../engine/types'
import { CONTACT_FIELDS, FIELDS, gateStep, reviewStep } from './fields'

const applicationFields: FieldSpec[] = [
  ...CONTACT_FIELDS,
  FIELDS.resume,
  { id: 'availability', label: 'Weekly Availability', kind: 'select', required: true, options: ['Weekdays', 'Weekends', 'Both'] },
]

export const onepage: SiteConfig = {
  id: 'onepage',
  name: 'Onepage Careers',
  kind: 'ats',
  tagline: 'Apply In One Page, With Or Without An Account',
  mimics: 'one-page ATS where signing in is optional: apply as a guest, or sign in first to reuse saved details, then '
    + 'a review',
  flows: [
    {
      id: 'guest',
      steps: [{ id: 'application', title: 'Your Application', kind: 'form', fields: applicationFields }, reviewStep('Submit')],
    },
    {
      id: 'member',
      steps: [
        gateStep('sign-in', 'Sign In To Use Saved Details'),
        { id: 'application', title: 'Your Application', kind: 'form', fields: applicationFields },
        reviewStep('Submit'),
      ],
    },
  ],
  postings: ['onp-1', 'onp-2', 'onp-3', 'onp-4'],
}
