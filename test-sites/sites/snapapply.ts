import type { SiteConfig } from '../engine/types'
import { reviewStep } from './fields'

export const snapapply: SiteConfig = {
  id: 'snapapply',
  name: 'SnapApply',
  kind: 'board',
  tagline: 'Your Profile, One Tap Away From The Hiring Team',
  mimics: 'one-click job board that applies with the profile on file after a single review and confirm',
  board: {
    layout: 'search',
    signIn: 'to-apply',
    popups: [],
    filters: ['keyword', 'remote', 'level'],
  },
  flows: [{ id: 'one-click', steps: [reviewStep('Apply With My Profile')] }],
  postings: ['snp-1', 'snp-2', 'snp-3', 'snp-4'],
}
