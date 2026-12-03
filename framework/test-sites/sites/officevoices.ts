import type { SiteConfig } from '../engine/types'

export const officevoices: SiteConfig = {
  id: 'officevoices',
  name: 'OfficeVoices',
  kind: 'board',
  tagline: 'Hear It From The People Who Work There',
  mimics: 'company-reviews job board that walls postings behind a sign-in, interrupts with pop-ups on load and on scroll, '
    + 'and sends every apply out to an employer ATS',
  board: {
    layout: 'search',
    signIn: 'to-view',
    popups: [
      {
        id: 'join-community', title: 'Join To Unlock Reviews And Salaries',
        body: 'Create a free account to read every review and see pay ranges for this role.',
        trigger: 'on-load', dismissLabel: 'Maybe Later',
      },
      {
        id: 'share-review', title: 'Share A Review To Keep Browsing',
        body: 'Help others by reviewing a past or current employer anonymously.',
        trigger: 'on-scroll', dismissLabel: 'Not Now',
      },
    ],
    filters: ['keyword', 'location', 'remote'],
  },
  flows: [],
  postings: ['stw-2', 'frm-2', 'psh-2', 'sgt-1', 'olm-1'],
}
