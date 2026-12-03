import type { SiteConfig } from '../engine/types'

export const matchstream: SiteConfig = {
  id: 'matchstream',
  name: 'MatchStream',
  kind: 'board',
  tagline: 'Roles Ranked For You, Refreshed Every Morning',
  mimics: 'AI-matched job feed that recommends postings from the profile skills and sends every apply out to an '
    + 'employer ATS, except a posting it says it cannot put the user forward for',
  board: {
    layout: 'feed',
    signIn: 'none',
    popups: [
      {
        id: 'tune-matches', title: 'Tune Your Matches',
        body: 'Tell us which roles you like and the feed will learn your taste.',
        trigger: 'on-view', dismissLabel: 'Got It',
      },
    ],
    filters: ['remote', 'level'],
  },
  flows: [],
  postings: ['stw-3', 'frm-3', 'psh-3', 'brt-3', 'onp-2', 'sgt-2', 'olm-2', 'pff-2', 'mst-1'],
}
