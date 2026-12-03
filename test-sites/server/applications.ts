import { currentStep, issuedCode } from '../engine/flow'
import type { ApplicationState, FlowSpec } from '../engine/types'

export interface MailMessage {
  to: string
  siteId: string
  applicationId: string
  postingId: string
  stepId: string
  code: string
  sentAt: number
}

export interface TrackedApplication {
  state: ApplicationState
  flow: FlowSpec
}

export interface ApplicationBook {
  get(id: string): TrackedApplication | undefined
  save(application: TrackedApplication, now: number): void
  findInProgress(match: Pick<ApplicationState, 'siteId' | 'postingId' | 'employerId' | 'applicantEmail'>): TrackedApplication | undefined
  mailFor(email: string): MailMessage[]
  clear(): void
}

export function createApplicationBook(): ApplicationBook {
  const applications = new Map<string, TrackedApplication>()
  const mail: MailMessage[] = []
  const mailed = new Set<string>()

  const sendCodeIfDue = ({ state, flow }: TrackedApplication, now: number) => {
    const step = currentStep(flow, state)
    const key = `${state.id}#${state.stepIndex}`
    if (state.status !== 'in-progress' || step?.gate !== 'email-code' || mailed.has(key)) return
    mailed.add(key)
    mail.push({
      to: state.applicantEmail, siteId: state.siteId, applicationId: state.id, postingId: state.postingId, stepId: step.id,
      code: issuedCode(state), sentAt: now,
    })
  }

  return {
    get: (id) => applications.get(id),
    save(application, now) {
      applications.set(application.state.id, application)
      sendCodeIfDue(application, now)
    },
    findInProgress(match) {
      return [...applications.values()].find(({ state }) => state.status === 'in-progress'
        && state.siteId === match.siteId && state.postingId === match.postingId
        && state.employerId === match.employerId && state.applicantEmail === match.applicantEmail)
    },
    mailFor(email) {
      const address = email.trim().toLowerCase()
      return mail.filter((message) => message.to === address)
    },
    clear() {
      applications.clear()
      mail.length = 0
      mailed.clear()
    },
  }
}
