import type { SiteConfig } from '../engine/types'
import { reviewStep } from './fields'

export const seedling: SiteConfig = {
  id: 'seedling',
  name: 'Seedling Roles',
  kind: 'board',
  tagline: 'Early Teams, Big Ownership',
  mimics: 'startup job board that applies with the profile on file plus a required note to the founder, then a review',
  board: {
    layout: 'search',
    signIn: 'to-apply',
    popups: [],
    filters: ['keyword', 'location', 'remote', 'salaryMin'],
  },
  flows: [
    {
      id: 'note',
      steps: [
        {
          id: 'founder-note', title: 'Write A Note To The Founder', kind: 'form',
          fields: [{ id: 'founderNote', label: 'Why Are You Excited About This Company?', kind: 'textarea', required: true }],
        },
        reviewStep('Send Application'),
      ],
    },
  ],
  postings: ['sdl-1', 'sdl-2', 'sdl-3', 'sdl-4'],
}
