import { GUIDE_SKILLS } from './getting-started'
import type { PageTourDefinition, TourStep } from './page-tour'

export const TOUR_PAGES = ['applications', 'jobs', 'cvs', 'facts', 'network', 'profile', 'settings', 'skills'] as const
export type TourPage = (typeof TOUR_PAGES)[number]

export const PAGE_GUIDE_ANCHOR = 'page-guide'
export const PAGE_GUIDE_LABEL = 'Page Guide'
export const GETTING_STARTED_LINK = 'Open The Getting Started Guide'

/** An example request for the agent, quoted from the Getting Started guide so both say the same words. */
export function agentPhrase(skill: string, index = 0): string {
  const prompt = GUIDE_SKILLS.find((entry) => entry.skill === skill)?.prompts[index]
  if (prompt === undefined) throw new Error(`no Getting Started prompt ${index} for skill "${skill}"`)
  return `"${prompt}"`
}

const replayStep: TourStep = {
  anchor: PAGE_GUIDE_ANCHOR,
  title: 'Replay This Guide',
  body: 'Click the ? button any time to see these tips again. For what to ask your agent, open the Getting Started guide.',
}

export const PAGE_TOURS: Readonly<Record<TourPage, PageTourDefinition>> = {
  applications: {
    version: 1,
    steps: [
      {
        anchor: 'applications-filters',
        title: 'Filter And Search',
        body: 'Pick a status to see only those applications, or search by company, title or location. Reset clears both.',
      },
      {
        anchor: 'applications-layout',
        title: 'Board Or List',
        body: 'Board shows a column per stage: open a card, or drag it to move it on. List is a table where you can select several applications to set their status or delete them at once.',
      },
      {
        anchor: 'applications-add',
        title: 'Add An Application',
        body: `Log an application you made yourself, with its posting link and job description. Your agent keeps them up to date too: say ${agentPhrase('track', 1)}.`,
      },
      {
        anchor: 'applications-sort-mail',
        title: 'Sort Your Job Mail',
        body: `Your agent labels clear application confirmations and rejections and takes them out of your Inbox. Interviews, assessments, offers and recruiter mail stay in your Inbox and show under Mail Waiting On You until you mark them Done; anything it is unsure of stays put. Upcoming Interviews lists your rounds for the next two weeks. In your agent, say ${agentPhrase('sort-mail')}.`,
      },
      {
        anchor: 'applications-settings',
        title: 'Applying Settings',
        body: 'Change how your agent applies, such as whether it asks before every submission, without leaving this page.',
      },
      replayStep,
    ],
  },
  jobs: {
    version: 1,
    steps: [
      {
        anchor: 'jobs-status-filter',
        title: 'Filter By Status',
        body: 'Show every job, only the ones you have not applied to, or the ones at one application status.',
      },
      {
        anchor: 'jobs-job-column',
        title: 'Open A Posting',
        body: 'Click a job title to open its posting in a new tab. Status and Applied show whether you applied and when.',
      },
      {
        anchor: 'jobs-settings',
        title: 'Search Settings',
        body: `Set what and where your agent searches. Jobs show up here after you ask your agent: ${agentPhrase('find')}.`,
      },
      replayStep,
    ],
  },
  cvs: {
    version: 1,
    steps: [
      {
        anchor: 'cvs-tabs',
        title: 'CVs, Facts And Skills',
        body: 'Your saved CVs, and the Experience Facts and Skills they are written from, each on its own tab.',
      },
      {
        anchor: 'cvs-list',
        title: 'Pick A CV',
        body: 'Current Profile is built from your profile as it is now; tailored and imported CVs follow. Click one to preview it.',
      },
      {
        anchor: 'cvs-preview-actions',
        title: 'Print, Edit Or Polish',
        body: 'Pick a paper size and print to PDF, mark a CV as the Base your agent tailors from, edit it by hand, or have your agent polish it.',
      },
      {
        anchor: 'cvs-tailor',
        title: 'Tailor For A Job',
        body: `Pick a saved job and your agent writes a CV tailored to it. In your agent, say ${agentPhrase('cv')}.`,
      },
      replayStep,
    ],
  },
  facts: {
    version: 1,
    steps: [
      {
        anchor: 'facts-roles',
        title: 'Your Roles',
        body: 'Each role in your Experience, with how many facts cover it. Augment one to have your agent draft facts for it.',
      },
      {
        anchor: 'facts-chat',
        title: 'Ask Your Agent',
        body: `Tell your agent about your work here and it proposes facts. In your own agent, say ${agentPhrase('augment')}.`,
      },
      {
        anchor: 'facts-status',
        title: 'Review By Status',
        body: 'Proposed facts wait for you. Accept the true ones: your CV is written only from accepted facts. Archive the rest.',
      },
      {
        anchor: 'facts-groups',
        title: 'Edit And Reorder',
        body: 'Facts are grouped by company and project. Open a project to edit a fact, and drag its handle to reorder.',
      },
      replayStep,
    ],
  },
  network: {
    version: 1,
    steps: [
      {
        anchor: 'network-add',
        title: 'Add A Contact',
        body: 'Log someone you know or reached out to yourself, so their messages sit beside the ones your agent sends.',
      },
      {
        anchor: 'network-filters',
        title: 'Filter And Sort',
        body: 'Narrow the list by status, channel or role, change the order, or search a name or company.',
      },
      {
        anchor: 'network-name-column',
        title: 'Open A Contact',
        body: 'Click a row to see every message and reply with that person and to update their status.',
      },
      {
        anchor: 'network-settings',
        title: 'Network Settings',
        body: `Set how your agent reaches out and how many intros a day. To find people, say ${agentPhrase('network')}.`,
      },
      replayStep,
    ],
  },
  profile: {
    version: 1,
    steps: [
      {
        anchor: 'profile-sections',
        title: 'Profile Sections',
        body: 'Jump between the parts of your profile. A dot marks a section with unsaved changes.',
      },
      {
        anchor: 'profile-still-needed',
        title: 'Still Needed',
        body: 'Answers Job Duck needs before it can find or apply for you. Click one to jump to its field.',
      },
      {
        anchor: 'profile-fields',
        title: 'Edit Your Profile',
        body: `Every skill reads your profile first. To fill it from a resume, drop the file in inbox/ and tell your agent ${agentPhrase('setup', 1)}.`,
      },
      {
        anchor: 'profile-save',
        title: 'Save Or Discard',
        body: 'Save keeps your changes. Discard shows once you change something and brings back the saved profile.',
      },
      replayStep,
    ],
  },
  settings: {
    version: 1,
    steps: [
      {
        anchor: 'settings-tabs',
        title: 'Settings Sections',
        body: 'One tab per area. A module\'s tab shows once the module is on.',
      },
      {
        anchor: 'settings-mode',
        title: 'Pick A Mode',
        body: 'A mode sets the applying, consent and email settings in one go.',
      },
      {
        anchor: 'settings-save',
        title: 'Save Your Changes',
        body: 'Nothing changes until you Save. Discard brings back the saved settings.',
      },
      {
        anchor: 'settings-path',
        title: 'Where It Lives',
        body: `Settings are stored in this file in your Job Duck home. You can also tell your agent ${agentPhrase('setup')}.`,
      },
      replayStep,
    ],
  },
  skills: {
    version: 1,
    steps: [
      {
        anchor: 'skills-augment',
        title: 'Research Skills',
        body: `Your agent reads postings for your target titles and proposes the skills they ask for. In your own agent, say ${agentPhrase('augment')}.`,
      },
      {
        anchor: 'skills-proposed',
        title: 'Proposed Skills',
        body: 'Mark each one you have, with a level if you like. Nothing here reaches a CV until you say I Have This.',
      },
      {
        anchor: 'skills-yours',
        title: 'Your Skills',
        body: 'Fix a name, category or level, then Save. A tailored CV picks only from these.',
      },
      {
        anchor: 'skills-add',
        title: 'Add A Skill',
        body: 'Add any skill the research missed, with its category and level.',
      },
      replayStep,
    ],
  },
}
