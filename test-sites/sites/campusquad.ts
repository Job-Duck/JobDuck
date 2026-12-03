import type { SiteConfig } from '../engine/types'
import { FIELDS, reviewStep } from './fields'

export const campusquad: SiteConfig = {
  id: 'campusquad',
  name: 'Campus Quad',
  kind: 'board',
  tagline: 'Internships And First Jobs For Students',
  mimics: 'student job board that requires a sign-in to search, with a quick apply flow on some postings and an external '
    + 'employer ATS on others',
  board: {
    layout: 'search',
    signIn: 'to-search',
    popups: [],
    filters: ['keyword', 'location', 'employmentType', 'level'],
  },
  flows: [
    {
      id: 'quick',
      steps: [
        {
          id: 'student-details', title: 'Student Details', kind: 'form',
          fields: [
            { id: 'school', label: 'School', kind: 'text', required: true },
            { id: 'graduationDate', label: 'Expected Graduation Date', kind: 'date', required: true },
            FIELDS.resumeOnFile,
          ],
        },
        reviewStep('Submit Quick Apply'),
      ],
    },
  ],
  postings: ['cmq-1', 'cmq-2', 'cmq-3', 'pff-1', 'brt-2'],
}
