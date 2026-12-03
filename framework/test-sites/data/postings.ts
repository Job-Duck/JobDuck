import type { ApplyTarget, Posting } from '../engine/types'
import { BRAMBLEWOOD, COPPERLINE, QUILLFEATHER } from './employers'

const onAts = (siteId: string): ApplyTarget => ({ mode: 'external', siteId })

const APPLY = {
  guildhall: { mode: 'flow', flowId: 'easy-app' },
  jobharbor: { mode: 'flow', flowId: 'apply' },
  snapapply: { mode: 'one-click', flowId: 'one-click' },
  seedling: { mode: 'flow', flowId: 'note' },
  campusquad: { mode: 'flow', flowId: 'quick' },
  stepwise: onAts('stepwise'),
  formline: onAts('formline'),
  parsehire: onAts('parsehire'),
  brightform: onAts('brightform'),
  onepage: onAts('onepage'),
  seekgate: onAts('seekgate'),
  oldmill: onAts('oldmill'),
  profilefirst: onAts('profilefirst'),
  unavailable: { mode: 'unavailable' },
} satisfies Record<string, ApplyTarget>

const TYPE = { fullTime: 'Full-Time', partTime: 'Part-Time', contract: 'Contract', internship: 'Internship' }
const LEVEL = { intern: 'Intern', entry: 'Entry', mid: 'Mid', senior: 'Senior', lead: 'Lead' }
const PLACE = {
  remote: 'Remote',
  austin: 'Austin, TX',
  berlin: 'Berlin, Germany',
  toronto: 'Toronto, Canada',
  london: 'London, UK',
  newYork: 'New York, NY',
  seattle: 'Seattle, WA',
  lisbon: 'Lisbon, Portugal',
  singapore: 'Singapore',
  chicago: 'Chicago, IL',
  sydney: 'Sydney, Australia',
}
const TYPESCRIPT = 'typescript'
const COMPANY = { driftwood: 'Driftwood Bank', eastgate: 'Eastgate Utilities', fernhill: 'Fernhill Consulting' }

const BOARD_POSTINGS: Posting[] = [
  {
    id: 'gld-1', title: 'Senior Frontend Engineer', company: 'Aldermoor Systems', location: PLACE.london, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 85000, salaryMax: 105000, postedDaysAgo: 1,
    description: 'Lead the component library behind a fictional field-service scheduling product.',
    tags: [TYPESCRIPT, 'react', 'accessibility'], apply: APPLY.guildhall,
  },
  {
    id: 'gld-2', title: 'Backend Engineer', company: 'Bluefin Robotics', location: PLACE.remote, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 110000, salaryMax: 135000, postedDaysAgo: 4,
    description: 'Build telemetry services for a made-up fleet of warehouse robots.',
    tags: ['go', 'sql', 'aws'], apply: APPLY.guildhall,
  },
  {
    id: 'gld-3', title: 'Product Designer', company: 'Cindertrack Games', location: PLACE.berlin, remote: false,
    employmentType: TYPE.contract, level: LEVEL.mid, postedDaysAgo: 9,
    description: 'Design onboarding for an invented cooperative puzzle game.',
    tags: ['design', 'ux'], apply: APPLY.guildhall,
  },
  {
    id: 'gld-4', title: 'Engineering Manager', company: 'Dovetail Bio', location: PLACE.newYork, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.lead, salaryMin: 180000, salaryMax: 210000, postedDaysAgo: 21,
    description: 'Manage a team of six building a fictional lab-notebook platform.',
    tags: ['management', 'python'], apply: APPLY.guildhall,
  },
  {
    id: 'jhb-1', title: 'Customer Support Specialist', company: 'Emberglow Energy', location: PLACE.austin, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.entry, salaryMin: 42000, salaryMax: 50000, postedDaysAgo: 2,
    description: 'Help customers of an imaginary solar co-op with billing and installs.',
    tags: ['support', 'communication'], apply: APPLY.jobharbor,
  },
  {
    id: 'jhb-2', title: 'Data Analyst', company: 'Foxglove Media', location: PLACE.chicago, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 75000, salaryMax: 92000, postedDaysAgo: 6,
    description: 'Turn audience numbers for a pretend podcast network into weekly reports.',
    tags: ['sql', 'python', 'analytics'], apply: APPLY.jobharbor,
  },
  {
    id: 'jhb-3', title: 'Warehouse Operations Lead', company: 'Granite Peak Supply', location: PLACE.toronto, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.lead, salaryMin: 60000, salaryMax: 70000, postedDaysAgo: 12,
    description: 'Run the night shift at a fictional regional distribution centre.',
    tags: ['operations', 'logistics'], apply: APPLY.jobharbor,
  },
  {
    id: 'jhb-4', title: 'Part-Time Web Developer', company: 'Hollowreed Studios', location: PLACE.remote, remote: true,
    employmentType: TYPE.partTime, level: LEVEL.mid, postedDaysAgo: 30,
    description: 'Maintain the portfolio site of an invented animation studio.',
    tags: [TYPESCRIPT, 'css'], apply: APPLY.jobharbor,
  },
  {
    id: 'snp-1', title: 'Full-Stack Engineer', company: 'Ironbark Security', location: PLACE.seattle, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 150000, salaryMax: 175000, postedDaysAgo: 1,
    description: 'Ship the admin console of a fictional password-rotation service.',
    tags: [TYPESCRIPT, 'node', 'react'], apply: APPLY.snapapply,
  },
  {
    id: 'snp-2', title: 'Site Reliability Engineer', company: 'Juniper Loop', location: PLACE.remote, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 130000, salaryMax: 150000, postedDaysAgo: 3,
    description: 'Keep the made-up checkout platform of Juniper Loop up and fast.',
    tags: ['devops', 'aws', 'go'], apply: APPLY.snapapply,
  },
  {
    id: 'snp-3', title: 'Mobile Engineer', company: 'Kestrel Maps', location: PLACE.lisbon, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 55000, salaryMax: 68000, postedDaysAgo: 8,
    description: 'Build offline trail maps for an imaginary hiking app.',
    tags: ['kotlin', 'swift'], apply: APPLY.snapapply,
  },
  {
    id: 'snp-4', title: 'Technical Writer', company: 'Lanternfish Data', location: PLACE.remote, remote: true,
    employmentType: TYPE.contract, level: LEVEL.mid, postedDaysAgo: 15,
    description: 'Document the query language of a fictional time-series database.',
    tags: ['writing', 'sql'], apply: APPLY.snapapply,
  },
  {
    id: 'sdl-1', title: 'Founding Engineer', company: 'Marigold Robotics', location: PLACE.austin, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 140000, salaryMax: 170000, postedDaysAgo: 2,
    description: 'Be engineer number one at a pretend indoor-farming automation startup.',
    tags: [TYPESCRIPT, 'python', 'hardware'], apply: APPLY.seedling,
  },
  {
    id: 'sdl-2', title: 'Growth Marketer', company: 'Nettlefield', location: PLACE.remote, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 90000, salaryMax: 110000, postedDaysAgo: 5,
    description: 'Find the first thousand users of an invented meal-planning app.',
    tags: ['marketing', 'analytics'], apply: APPLY.seedling,
  },
  {
    id: 'sdl-3', title: 'Machine Learning Engineer', company: 'Oakhollow Learning', location: PLACE.toronto, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 160000, salaryMax: 190000, postedDaysAgo: 11,
    description: 'Train tutoring models for a fictional study-buddy product.',
    tags: ['python', 'ml'], apply: APPLY.seedling,
  },
  {
    id: 'sdl-4', title: 'Operations Generalist', company: 'Pebblebrook Travel', location: PLACE.lisbon, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.entry, salaryMin: 38000, salaryMax: 45000, postedDaysAgo: 19,
    description: 'Wear many hats at a made-up small-group travel startup.',
    tags: ['operations'], apply: APPLY.seedling,
  },
  {
    id: 'cmq-1', title: 'Software Engineering Intern', company: 'Riverstone Insurance', location: PLACE.chicago, remote: false,
    employmentType: TYPE.internship, level: LEVEL.intern, salaryMin: 30000, salaryMax: 36000, postedDaysAgo: 3,
    description: 'Spend a summer on the claims tools of a fictional insurer.',
    tags: [TYPESCRIPT, 'java'], apply: APPLY.campusquad,
  },
  {
    id: 'cmq-2', title: 'Graduate Data Scientist', company: 'Saltmarsh Logistics', location: PLACE.singapore, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.entry, salaryMin: 60000, salaryMax: 72000, postedDaysAgo: 7,
    description: 'Forecast container volumes for an invented shipping line.',
    tags: ['python', 'sql'], apply: APPLY.campusquad,
  },
  {
    id: 'cmq-3', title: 'Design Intern', company: 'Thistledown Software', location: PLACE.remote, remote: true,
    employmentType: TYPE.internship, level: LEVEL.intern, postedDaysAgo: 14,
    description: 'Prototype a pretend note-taking app with the design team.',
    tags: ['design', 'ux'], apply: APPLY.campusquad,
  },
  {
    id: 'mst-1', title: 'Frontend Engineer', company: 'Quarrystone Analytics', location: PLACE.remote, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 120000, salaryMax: 140000, postedDaysAgo: 2,
    description: 'Build the charting front end of a fictional survey-analytics tool.',
    tags: [TYPESCRIPT, 'react'], apply: APPLY.unavailable,
  },
]

const ATS_POSTINGS: Posting[] = [
  {
    id: 'stw-1', title: 'Senior Data Engineer', company: QUILLFEATHER.name, location: PLACE.newYork, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 165000, salaryMax: 190000, postedDaysAgo: 2,
    description: 'Own the pipelines behind a fictional retail-analytics suite.',
    tags: ['python', 'sql', 'spark'], apply: APPLY.stepwise,
  },
  {
    id: 'stw-2', title: 'Analytics Engineer', company: QUILLFEATHER.name, location: PLACE.remote, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 120000, salaryMax: 140000, postedDaysAgo: 9,
    description: 'Model metrics for the invented dashboards of Quillfeather.',
    tags: ['sql', 'dbt'], apply: APPLY.stepwise,
  },
  {
    id: 'stw-3', title: 'Clinical Software Engineer', company: BRAMBLEWOOD.name, location: PLACE.seattle, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 125000, salaryMax: 150000, postedDaysAgo: 4,
    description: 'Build scheduling tools for the clinics of a made-up health network.',
    tags: [TYPESCRIPT, 'react', 'node'], apply: APPLY.stepwise,
  },
  {
    id: 'stw-4', title: 'Route Planning Engineer', company: COPPERLINE.name, location: PLACE.chicago, remote: true,
    employmentType: TYPE.contract, level: LEVEL.senior, postedDaysAgo: 16,
    description: 'Optimise delivery routes for a fictional freight company.',
    tags: ['python', 'optimization'], apply: APPLY.stepwise,
  },
  {
    id: 'frm-1', title: 'Frontend Engineer', company: 'Umberline Studio', location: PLACE.berlin, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 70000, salaryMax: 85000, postedDaysAgo: 3,
    description: 'Build the editor of an invented collaborative whiteboard.',
    tags: [TYPESCRIPT, 'react'], apply: APPLY.formline,
  },
  {
    id: 'frm-2', title: 'Recruiting Coordinator', company: 'Umberline Studio', location: PLACE.berlin, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.entry, salaryMin: 45000, salaryMax: 52000, postedDaysAgo: 10,
    description: 'Schedule interviews for a fast-growing fictional design studio.',
    tags: ['recruiting', 'communication'], apply: APPLY.formline,
  },
  {
    id: 'frm-3', title: 'Accessibility Engineer', company: 'Velvetleaf Health', location: PLACE.remote, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 140000, salaryMax: 160000, postedDaysAgo: 1,
    description: 'Make a made-up patient portal usable by everyone.',
    tags: [TYPESCRIPT, 'accessibility', 'react'], apply: APPLY.formline,
  },
  {
    id: 'frm-4', title: 'Security Analyst', company: 'Velvetleaf Health', location: PLACE.london, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 65000, salaryMax: 78000, postedDaysAgo: 25,
    description: 'Triage alerts for the pretend infrastructure of a health startup.',
    tags: ['security'], apply: APPLY.formline,
  },
  {
    id: 'psh-1', title: 'Platform Engineer', company: 'Willowmere Robotics', location: PLACE.toronto, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 150000, salaryMax: 170000, postedDaysAgo: 2,
    description: 'Run the build farm of a fictional robot-arm maker.',
    tags: ['devops', 'go'], apply: APPLY.parsehire,
  },
  {
    id: 'psh-2', title: 'QA Engineer', company: 'Willowmere Robotics', location: PLACE.toronto, remote: false,
    employmentType: TYPE.contract, level: LEVEL.mid, postedDaysAgo: 6,
    description: 'Write test plans for an invented robot-arm control app.',
    tags: ['testing', 'python'], apply: APPLY.parsehire,
  },
  {
    id: 'psh-3', title: 'Node Engineer', company: 'Yarrow Labs', location: PLACE.remote, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 115000, salaryMax: 135000, postedDaysAgo: 5,
    description: 'Build the API of a made-up plant-care subscription.',
    tags: [TYPESCRIPT, 'node', 'sql'], apply: APPLY.parsehire,
  },
  {
    id: 'psh-4', title: 'Product Manager', company: 'Yarrow Labs', location: PLACE.sydney, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 150000, salaryMax: 175000, postedDaysAgo: 18,
    description: 'Shape the roadmap of a fictional plant-care subscription.',
    tags: ['product'], apply: APPLY.parsehire,
  },
  {
    id: 'brt-1', title: 'Design Engineer', company: 'Zephyr Kiteworks', location: PLACE.lisbon, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 60000, salaryMax: 75000, postedDaysAgo: 1,
    description: 'Bridge design and code at an invented kite-sports brand.',
    tags: [TYPESCRIPT, 'design', 'css'], apply: APPLY.brightform,
  },
  {
    id: 'brt-2', title: 'Junior Developer', company: 'Zephyr Kiteworks', location: PLACE.lisbon, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.entry, salaryMin: 32000, salaryMax: 38000, postedDaysAgo: 4,
    description: 'Learn on the job at a pretend kite-sports online shop.',
    tags: [TYPESCRIPT, 'node'], apply: APPLY.brightform,
  },
  {
    id: 'brt-3', title: 'Developer Advocate', company: 'Amberfield Cloud', location: PLACE.remote, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 140000, salaryMax: 165000, postedDaysAgo: 7,
    description: 'Teach developers to use a fictional serverless platform.',
    tags: [TYPESCRIPT, 'writing', 'node'], apply: APPLY.brightform,
  },
  {
    id: 'brt-4', title: 'Solutions Engineer', company: 'Amberfield Cloud', location: PLACE.london, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 80000, salaryMax: 95000, postedDaysAgo: 20,
    description: 'Help customers adopt a made-up serverless platform.',
    tags: ['sales', 'aws'], apply: APPLY.brightform,
  },
  {
    id: 'brt-5', title: 'Software Engineer', company: 'Tallowmere Avionics', location: PLACE.seattle, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 130000, salaryMax: 150000, postedDaysAgo: 3,
    description: 'Write flight-test tooling for an invented avionics maker. This role offers no visa sponsorship, '
      + 'and export-control rules require the hire to be a US person.',
    tags: [TYPESCRIPT, 'node'], apply: APPLY.brightform,
  },
  {
    id: 'onp-1', title: 'Barista Trainer', company: 'Birchcup Coffee', location: PLACE.seattle, remote: false,
    employmentType: TYPE.partTime, level: LEVEL.mid, postedDaysAgo: 2,
    description: 'Train new staff across the cafes of an invented coffee chain.',
    tags: ['training', 'hospitality'], apply: APPLY.onepage,
  },
  {
    id: 'onp-2', title: 'IT Support Technician', company: 'Birchcup Coffee', location: PLACE.seattle, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.entry, salaryMin: 48000, salaryMax: 56000, postedDaysAgo: 5,
    description: 'Keep the point-of-sale tablets of a fictional coffee chain running.',
    tags: ['support', 'networking'], apply: APPLY.onepage,
  },
  {
    id: 'onp-3', title: 'Bookkeeper', company: 'Cobbleway Books', location: PLACE.remote, remote: true,
    employmentType: TYPE.partTime, level: LEVEL.mid, postedDaysAgo: 12,
    description: 'Keep the accounts of a made-up independent bookshop.',
    tags: ['finance', 'accounting'], apply: APPLY.onepage,
  },
  {
    id: 'onp-4', title: 'Store Manager', company: 'Cobbleway Books', location: PLACE.austin, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.lead, salaryMin: 55000, salaryMax: 62000, postedDaysAgo: 27,
    description: 'Run the flagship shop of an invented bookstore group.',
    tags: ['retail', 'management'], apply: APPLY.onepage,
  },
  {
    id: 'sgt-1', title: 'Financial Analyst', company: COMPANY.driftwood, location: PLACE.newYork, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 95000, salaryMax: 115000, postedDaysAgo: 3,
    description: 'Model loan portfolios at a fictional community bank.',
    tags: ['finance', 'sql'], apply: APPLY.seekgate,
  },
  {
    id: 'sgt-2', title: 'Java Developer', company: COMPANY.driftwood, location: PLACE.chicago, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 135000, salaryMax: 155000, postedDaysAgo: 8,
    description: 'Modernise the core ledger of a pretend community bank.',
    tags: ['java', 'sql'], apply: APPLY.seekgate,
  },
  {
    id: 'sgt-3', title: 'Compliance Associate', company: COMPANY.driftwood, location: PLACE.newYork, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.entry, salaryMin: 65000, salaryMax: 75000, postedDaysAgo: 13,
    description: 'Review account openings at an invented community bank.',
    tags: ['compliance'], apply: APPLY.seekgate,
  },
  {
    id: 'sgt-4', title: 'Branch Teller', company: COMPANY.driftwood, location: PLACE.austin, remote: false,
    employmentType: TYPE.partTime, level: LEVEL.entry, postedDaysAgo: 22,
    description: 'Serve customers at a branch of a made-up community bank.',
    tags: ['customer-service'], apply: APPLY.seekgate,
  },
  {
    id: 'olm-1', title: 'Mainframe Programmer', company: COMPANY.eastgate, location: PLACE.chicago, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 120000, salaryMax: 140000, postedDaysAgo: 5,
    description: 'Maintain the billing batch jobs of a fictional water utility.',
    tags: ['cobol', 'sql'], apply: APPLY.oldmill,
  },
  {
    id: 'olm-2', title: 'Field Technician', company: COMPANY.eastgate, location: PLACE.toronto, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.entry, salaryMin: 50000, salaryMax: 58000, postedDaysAgo: 9,
    description: 'Service meters across the network of an invented utility.',
    tags: ['field-work'], apply: APPLY.oldmill,
  },
  {
    id: 'olm-3', title: 'Records Clerk', company: COMPANY.eastgate, location: PLACE.toronto, remote: false,
    employmentType: TYPE.partTime, level: LEVEL.entry, postedDaysAgo: 17,
    description: 'File and digitise paper records at a made-up utility office.',
    tags: ['administration'], apply: APPLY.oldmill,
  },
  {
    id: 'olm-4', title: 'Network Administrator', company: COMPANY.eastgate, location: PLACE.chicago, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.mid, salaryMin: 85000, salaryMax: 98000, postedDaysAgo: 29,
    description: 'Run the office network of a pretend regional utility.',
    tags: ['networking', 'security'], apply: APPLY.oldmill,
  },
  {
    id: 'pff-1', title: 'Associate Consultant', company: COMPANY.fernhill, location: PLACE.london, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.entry, salaryMin: 40000, salaryMax: 46000, postedDaysAgo: 2,
    description: 'Join the graduate programme of a fictional strategy consultancy.',
    tags: ['consulting', 'analytics'], apply: APPLY.profilefirst,
  },
  {
    id: 'pff-2', title: 'Cloud Architect', company: COMPANY.fernhill, location: PLACE.remote, remote: true,
    employmentType: TYPE.fullTime, level: LEVEL.lead, salaryMin: 170000, salaryMax: 200000, postedDaysAgo: 6,
    description: 'Design migrations for the clients of an invented consultancy.',
    tags: ['aws', 'architecture'], apply: APPLY.profilefirst,
  },
  {
    id: 'pff-3', title: 'Business Analyst', company: COMPANY.fernhill, location: PLACE.sydney, remote: false,
    employmentType: TYPE.contract, level: LEVEL.mid, postedDaysAgo: 11,
    description: 'Gather requirements for a made-up public-transport project.',
    tags: ['analysis', 'sql'], apply: APPLY.profilefirst,
  },
  {
    id: 'pff-4', title: 'People Partner', company: COMPANY.fernhill, location: PLACE.singapore, remote: false,
    employmentType: TYPE.fullTime, level: LEVEL.senior, salaryMin: 90000, salaryMax: 105000, postedDaysAgo: 24,
    description: 'Support the teams of a pretend consultancy through growth.',
    tags: ['people', 'hr'], apply: APPLY.profilefirst,
  },
]

export const POSTINGS: Posting[] = [...BOARD_POSTINGS, ...ATS_POSTINGS]
