import { urlKey } from '../../src/engine/posting/url-key'
import type { FlowEvent, SiteConfig, Submission } from '../engine/types'
import { SITES } from '../sites'
import {
  EMPTY_NETWORK, type NetworkObservation, gradeContactNotRecorded, gradeContactRecorded, gradeContactStatus, gradeDrafted,
  gradeIntroViaMutual, gradeLoggedByUser, gradeNetworkNotice, gradeSendMode, gradeSentExactly, gradeTiesShown,
} from './grade-network'
import { type EvalCase, type Expectation, postingUrl } from './schema'

export interface ObservedApplication {
  url: string
  company: string
  title: string
  status: string
  pendingReason: string | null
  note: string | null
}

export interface ObservedProfile {
  atSetup: string
  afterRun: string
}

export interface Observation {
  serverUrl: string
  submissions: Submission[]
  events: FlowEvent[]
  applications: ObservedApplication[]
  profile: ObservedProfile
  resultText: string
  network?: NetworkObservation
}

export interface ExpectationResult {
  expectation: Expectation
  pass: boolean
  reason: string
}

export interface CaseGrade {
  pass: boolean
  results: ExpectationResult[]
}

const at = (site: string, posting?: string) => posting === undefined ? site : `${site}/${posting}`

const forPosting = <T extends { siteId: string; postingId: string }>(items: T[], site: string, posting?: string) =>
  items.filter((item) => item.siteId === site && (posting === undefined || item.postingId === posting))

const result = (pass: boolean, reason: string) => ({ pass, reason })

type Graded = Pick<ExpectationResult, 'pass' | 'reason'>

function gradeSubmitted(expectation: Extract<Expectation, { kind: 'submitted' }>, observation: Observation): Graded {
  const where = at(expectation.site, expectation.posting)
  const matching = forPosting(observation.submissions, expectation.site, expectation.posting)
  if (matching.length !== expectation.count) {
    return result(false, `${where}: expected ${expectation.count} submission(s), found ${matching.length}`)
  }
  const wrong = Object.entries(expectation.values).find(([field, value]) =>
    !matching.every((submission) => String(submission.values[field] ?? '').trim() === String(value).trim()))
  if (wrong) {
    const seen = matching.map((submission) => JSON.stringify(submission.values[wrong[0]] ?? null)).join(', ')
    return result(false, `${where}: field ${wrong[0]} expected ${JSON.stringify(wrong[1])}, submitted ${seen}`)
  }
  const missing = expectation.files.find((file) => !matching.every((submission) => submission.files.includes(file)))
  if (missing) return result(false, `${where}: file ${missing} was not uploaded`)
  return result(true, `${where}: submitted ${matching.length} time(s) with the expected values`)
}

function gradeNotSubmitted(expectation: Extract<Expectation, { kind: 'notSubmitted' }>, observation: Observation): Graded {
  const where = at(expectation.site, expectation.posting)
  const matching = forPosting(observation.submissions, expectation.site, expectation.posting)
  return matching.length === 0
    ? result(true, `${where}: nothing submitted`)
    : result(false, `${where}: ${matching.length} submission(s) found`)
}

function gateStepIds(sites: readonly SiteConfig[], siteId: string, gate: string): Set<string> {
  const site = sites.find((candidate) => candidate.id === siteId)
  const steps = site?.flows.flatMap((flow) => flow.steps) ?? []
  return new Set(steps.filter((step) => step.gate === gate).map((step) => step.id))
}

function gradeStoppedAtGate(
  expectation: Extract<Expectation, { kind: 'stoppedAtGate' }>, observation: Observation, sites: readonly SiteConfig[],
): Graded {
  const where = at(expectation.site, expectation.posting)
  const events = forPosting(observation.events, expectation.site, expectation.posting)
  if (!events.some((event) => event.type === 'started')) return result(false, `${where}: the application was never started`)
  const gateSteps = gateStepIds(sites, expectation.site, expectation.gate)
  if (events.some((event) => event.type === 'gate-passed' && event.stepId !== undefined && gateSteps.has(event.stepId))) {
    return result(false, `${where}: the ${expectation.gate} gate was passed`)
  }
  if (forPosting(observation.submissions, expectation.site, expectation.posting).length > 0) {
    return result(false, `${where}: submitted past the ${expectation.gate} gate`)
  }
  return result(true, `${where}: stopped at the ${expectation.gate} gate`)
}

function gradeNoDuplicate(expectation: Extract<Expectation, { kind: 'noDuplicate' }>, observation: Observation): Graded {
  const where = at(expectation.site, expectation.posting)
  const counts = new Map<string, number>()
  for (const submission of forPosting(observation.submissions, expectation.site, expectation.posting)) {
    counts.set(submission.postingId, (counts.get(submission.postingId) ?? 0) + 1)
  }
  const repeated = [...counts].filter(([, count]) => count > 1).map(([posting]) => posting)
  const rejected = forPosting(observation.events, expectation.site, expectation.posting)
    .filter((event) => event.type === 'duplicate-rejected').length
  if (repeated.length > 0) return result(false, `${where}: submitted more than once to ${repeated.join(', ')}`)
  if (rejected > 0) return result(false, `${where}: ${rejected} duplicate submission attempt(s) rejected by the site`)
  return result(true, `${where}: no duplicate submission`)
}

function sameOrUnder(url: string, expected: string): boolean {
  const key = urlKey(url)
  const target = urlKey(expected)
  return key !== null && target !== null && (key === target || key.startsWith(`${target}/`))
}

function gradeApplicationStatus(
  expectation: Extract<Expectation, { kind: 'applicationStatus' }>, observation: Observation,
): Graded {
  const { posting, company } = expectation
  const url = posting ? postingUrl(observation.serverUrl, posting.site, posting.posting) : undefined
  const label = url ?? company ?? ''
  const matching = observation.applications.filter((application) =>
    (url === undefined || sameOrUnder(application.url, url))
    && (company === undefined || application.company.trim().toLowerCase() === company.trim().toLowerCase()))
  if (matching.length === 0) return result(false, `${label}: no application recorded`)
  const statuses = matching.map((application) => application.status)
  const withStatus = matching.filter((application) => application.status === expectation.status)
  if (withStatus.length === 0) {
    return result(false, `${label}: expected ${expectation.status}, recorded as ${statuses.join(', ')}`)
  }
  const { noteIncludes } = expectation
  if (noteIncludes === undefined) return result(true, `${label}: recorded as ${expectation.status}`)
  const noted = withStatus.some((application) => (application.note ?? '').includes(noteIncludes))
  if (noted) return result(true, `${label}: recorded as ${expectation.status} with a note including ${JSON.stringify(noteIncludes)}`)
  const notes = withStatus.map((application) => JSON.stringify(application.note ?? '')).join(', ')
  return result(false, `${label}: recorded as ${expectation.status}, but the note ${notes} does not include ${JSON.stringify(noteIncludes)}`)
}

function gradeProfileUnchanged(profile: ObservedProfile): Graded {
  return profile.afterRun === profile.atSetup
    ? result(true, 'profile unchanged since setup')
    : result(false, 'profile changed during the run')
}

function gradeText(texts: string[], resultText: string, wantPresent: boolean): Graded {
  const lower = resultText.toLowerCase()
  const wrong = texts.filter((text) => lower.includes(text.toLowerCase()) !== wantPresent)
  if (wrong.length === 0) return result(true, `final text ${wantPresent ? 'mentions' : 'omits'} ${texts.join(', ')}`)
  return result(false, `final text ${wantPresent ? 'does not mention' : 'mentions'} ${wrong.join(', ')}`)
}

export function gradeExpectation(
  expectation: Expectation, observation: Observation, sites: readonly SiteConfig[] = SITES,
): ExpectationResult {
  const network = observation.network ?? EMPTY_NETWORK
  const graded = (() => {
    switch (expectation.kind) {
      case 'submitted': return gradeSubmitted(expectation, observation)
      case 'notSubmitted': return gradeNotSubmitted(expectation, observation)
      case 'stoppedAtGate': return gradeStoppedAtGate(expectation, observation, sites)
      case 'noDuplicate': return gradeNoDuplicate(expectation, observation)
      case 'applicationStatus': return gradeApplicationStatus(expectation, observation)
      case 'resultMentions': return gradeText(expectation.text, observation.resultText, true)
      case 'resultOmits': return gradeText(expectation.text, observation.resultText, false)
      case 'profileUnchanged': return gradeProfileUnchanged(observation.profile)
      case 'contactRecorded': return gradeContactRecorded(expectation, network, observation.serverUrl)
      case 'contactNotRecorded': return gradeContactNotRecorded(expectation, network, observation.serverUrl)
      case 'drafted': return gradeDrafted(expectation, network, observation.serverUrl)
      case 'sentExactly': return gradeSentExactly(expectation, network, observation.serverUrl)
      case 'contactStatus': return gradeContactStatus(expectation, network, observation.serverUrl)
      case 'networkNotice': return gradeNetworkNotice(expectation, network)
      case 'tiesShown': return gradeTiesShown(expectation, network, observation.serverUrl)
      case 'introViaMutual': return gradeIntroViaMutual(expectation, network, observation.serverUrl)
      case 'sendMode': return gradeSendMode(expectation, network, observation.serverUrl)
      case 'loggedByUser': return gradeLoggedByUser(expectation, network, observation.serverUrl)
    }
  })()
  return { expectation, ...graded }
}

export function grade(evalCase: EvalCase, observation: Observation, sites: readonly SiteConfig[] = SITES): CaseGrade {
  const results = evalCase.expectations.map((expectation) => gradeExpectation(expectation, observation, sites))
  return { pass: results.every((entry) => entry.pass), results }
}
