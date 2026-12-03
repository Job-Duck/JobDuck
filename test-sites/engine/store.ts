import { readOr, writePrivateFile } from '../../src/engine/common/files'
import type { Account, FlowEvent, Submission } from './types'

export interface SubmissionStore {
  submissions(): Submission[]
  addSubmission(submission: Submission): void
  events(): FlowEvent[]
  addEvent(event: FlowEvent): void
  accounts(): Account[]
  addAccount(account: Account): void
  reset(): void
}

interface StoreData {
  submissions: Submission[]
  events: FlowEvent[]
  accounts: Account[]
}

const emptyData = (): StoreData => ({ submissions: [], events: [], accounts: [] })

class DataStore implements SubmissionStore {
  constructor(private readonly data: StoreData, private readonly persist: (data: StoreData) => void) {}

  submissions = () => [...this.data.submissions]
  events = () => [...this.data.events]
  accounts = () => [...this.data.accounts]

  addSubmission(submission: Submission): void {
    this.data.submissions.push(submission)
    this.persist(this.data)
  }

  addEvent(event: FlowEvent): void {
    this.data.events.push(event)
    this.persist(this.data)
  }

  addAccount(account: Account): void {
    this.data.accounts.push(account)
    this.persist(this.data)
  }

  reset(): void {
    Object.assign(this.data, emptyData())
    this.persist(this.data)
  }
}

export function createMemoryStore(): SubmissionStore {
  return new DataStore(emptyData(), () => {})
}

export function createJsonFileStore(path: string): SubmissionStore {
  const stored = JSON.parse(readOr(path, JSON.stringify(emptyData()))) as Partial<StoreData>
  const data = { ...emptyData(), ...stored }
  return new DataStore(data, (current) => writePrivateFile(path, `${JSON.stringify(current, null, 2)}\n`))
}
