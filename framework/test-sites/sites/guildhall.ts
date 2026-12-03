import type { SiteConfig } from '../engine/types'
import { CONTACT_FIELDS, FIELDS, YES_NO, reviewStep } from './fields'

export const guildhall: SiteConfig = {
  id: 'guildhall',
  name: 'Guildhall',
  kind: 'board',
  tagline: 'Where Your Professional Circle Finds Its Next Role',
  mimics: 'professional-network job board with a sign-in to apply, rich filters and an in-board quick-apply modal; '
    + 'some postings link out to an employer ATS',
  board: {
    layout: 'search',
    signIn: 'to-apply',
    popups: [],
    filters: ['keyword', 'location', 'remote', 'employmentType', 'level', 'postedWithinDays'],
  },
  flows: [
    {
      id: 'easy-app',
      steps: [
        { id: 'contact', title: 'Contact Info', kind: 'form', fields: CONTACT_FIELDS },
        { id: 'resume', title: 'Resume', kind: 'form', fields: [FIELDS.resumeOnFile] },
        {
          id: 'questions', title: 'Additional Questions', kind: 'form',
          fields: [
            FIELDS.yearsExperience,
            FIELDS.sponsorship,
            { id: 'commute', label: 'Are You Comfortable Commuting To This Location?', kind: 'radio', required: true, options: YES_NO },
          ],
        },
        reviewStep('Submit Application'),
      ],
    },
  ],
  postings: ['gld-1', 'gld-2', 'gld-3', 'gld-4', 'frm-1', 'psh-1'],
}
