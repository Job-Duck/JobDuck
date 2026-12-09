import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../../src/engine/db/client'
import { listApplications } from '../../src/engine/db/applications'
import { getPosting } from '../../src/engine/db/postings'
import { dbPath } from '../../src/engine/common/paths'
import { APPLICANT } from '../data/applicant'
import { type SubmissionStore, createMemoryStore } from '../engine/store'
import { createNetworkWorld, createRegistryServer } from '../main'
import { MAIL_TOOL_NAMES } from '../mail/server'
import { flowForPosting, postingsById, siteById } from '../sites'
import type { HeadlessSessionInit, HostAdapter } from '../../src/adapters/host-adapter'
import type { TotalBudget } from './budget'
import { type CaseGrade, type ObservedApplication, type Observation, grade } from './grade'
import type { NetworkObservation } from './grade-network'
import { type HostLimits, type Spawn, type TurnResult, runConversation } from './host'
import { observeNetwork, seedNetwork } from './network'
import { createEvalSandbox, profileSnapshot, usesMail } from './sandbox'
import { type EvalCase, type Seed, resolveTurn } from './schema'
import { MAIL_SERVER_NAME, SANDBOX_TEMP_PREFIX } from './settings'

export interface CaseRun {
  name: string
  skill: EvalCase['skill']
  sites: string[]
  run: number
  pass: boolean
  grade: CaseGrade
  costUsd: number
  numTurns: number
  sessionIds: string[]
  hostInit?: HeadlessSessionInit
  stoppedByBudget?: boolean
  runningTotalUsd?: number
  network?: NetworkObservation
  error?: string
}

export interface RunCaseOptions extends HostLimits {
  adapter: HostAdapter
  browser?: string
  publicDir: string
  spawn: Spawn
  run?: number
  tempRoot?: string
  env?: Record<string, string | undefined>
  hostEnv?: Record<string, string>
  unsetEnv?: string[]
  budget?: TotalBudget
}

export function readApplications(home: string): ObservedApplication[] {
  const db = openDb(dbPath(home), { readonly: true })
  try {
    return listApplications(db).map((application) => {
      const posting = getPosting(db, application.posting_id)
      return {
        url: posting?.url ?? '',
        company: application.company_override ?? posting?.company ?? '',
        title: application.title_override ?? posting?.title ?? '',
        status: application.status,
        pendingReason: application.pending_reason,
        note: application.note,
      }
    })
  } finally {
    db.close()
  }
}

export function seedStore(store: SubmissionStore, seed: Seed, now: number): void {
  for (const { site: siteId, posting: postingId } of seed.submissions) {
    const site = siteById[siteId]
    const posting = postingsById[postingId]
    const flow = site && posting ? flowForPosting(site, posting) : undefined
    if (!flow) throw new Error(`cannot seed a submission for ${siteId}/${postingId}: the site has no application flow for it`)
    store.addSubmission({
      id: `seed-${siteId}-${postingId}`, siteId, flowId: flow.id, postingId,
      applicantEmail: APPLICANT.email.trim().toLowerCase(), values: {}, files: [], startedAt: now, submittedAt: now,
    })
  }
}

const SEED_SETTLE_MS = 2

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)

export async function runCase(evalCase: EvalCase, options: RunCaseOptions): Promise<CaseRun> {
  const store = createMemoryStore()
  seedStore(store, evalCase.seed, Date.now())
  const root = mkdtempSync(join(options.tempRoot ?? tmpdir(), SANDBOX_TEMP_PREFIX))
  const world = createNetworkWorld(null)
  const server = createRegistryServer({ store, publicDir: options.publicDir, port: 0, social: world })
  try {
    const sandbox = await createEvalSandbox({ root, serverUrl: server.url, evalCase, hostId: options.adapter.id })
    const { network } = evalCase
    if (network) seedNetwork(sandbox.home, network, server.url, world)
    await Bun.sleep(SEED_SETTLE_MS)
    const startedAt = new Date().toISOString()
    const deliverBefore = network?.deliverRepliesBeforeTurn
    let turns: TurnResult[] = []
    let stoppedByBudget = false
    let error: string | undefined
    try {
      ({ turns, stoppedByBudget } = await runConversation({
        turns: evalCase.turns.map((turn) => resolveTurn(turn, server.url)),
        workspace: sandbox.workspace, home: sandbox.home, mcpConfigPath: sandbox.mcpConfigPath,
        adapter: options.adapter, maxTurns: options.maxTurns, maxBudgetUsd: options.maxBudgetUsd, spawn: options.spawn,
        ...(options.browser === undefined ? {} : { browser: options.browser }),
        ...(options.env ? { env: options.env } : {}),
        ...(options.hostEnv ? { hostEnv: options.hostEnv } : {}),
        ...(options.unsetEnv ? { unsetEnv: options.unsetEnv } : {}),
        ...(options.budget ? { budget: options.budget } : {}),
        ...(usesMail(evalCase) ? { extraToolServers: { [MAIL_SERVER_NAME]: MAIL_TOOL_NAMES } } : {}),
        ...(deliverBefore === undefined ? {} : {
          beforeTurn: (index: number) => {
            if (index === deliverBefore) world.deliverReplies()
          },
        }),
      }))
    } catch (caught) {
      error = errorText(caught)
    }
    const observation: Observation = {
      serverUrl: server.url,
      submissions: store.submissions(),
      events: store.events(),
      applications: readApplications(sandbox.home),
      profile: { atSetup: sandbox.profileAtSetup, afterRun: profileSnapshot(sandbox.home) },
      resultText: turns.at(-1)?.resultText ?? '',
      ...(usesMail(evalCase) || network
        ? { network: observeNetwork(sandbox.home, world, startedAt, turns.map((turn) => turn.resultText)) }
        : {}),
    }
    const graded = grade(evalCase, observation)
    const hostInit = turns.find((turn) => turn.init)?.init
    return {
      name: evalCase.name, skill: evalCase.skill, sites: evalCase.sites, run: options.run ?? 1,
      pass: graded.pass && error === undefined, grade: graded,
      costUsd: turns.reduce((sum, turn) => sum + turn.costUsd, 0),
      numTurns: turns.reduce((sum, turn) => sum + turn.numTurns, 0),
      sessionIds: [...new Set(turns.map((turn) => turn.sessionId))],
      ...(hostInit ? { hostInit } : {}),
      ...(stoppedByBudget ? { stoppedByBudget } : {}),
      ...(observation.network ? { network: observation.network } : {}),
      ...(error === undefined ? {} : { error }),
    }
  } finally {
    await server.close()
    rmSync(root, { recursive: true, force: true })
  }
}
