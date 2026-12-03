import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { SecretStore } from '../test-sites/evals/credentials'
import type { Spawn } from '../test-sites/evals/host'
import { runEvals } from '../test-sites/evals/main'
import type { EvalReport } from '../test-sites/evals/report'

const CASE = 'apply-stepwise-stops-at-email-code'
const RUN_COST_USD = 0.25
const BUDGET_USD = 10
const FICTIONAL_KEY = 'sk-ant-test-fictional-0000'

const fakeStore: SecretStore = {
  async get() { return FICTIONAL_KEY },
  async set() {},
  async delete() { return false },
}

describe('eval report written after each case run', () => {
  let tempRoot: string
  let savedHome: string | undefined

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'jobduck-eval-report-'))
    savedHome = process.env.HOME
    process.env.HOME = tempRoot
  })

  afterEach(() => {
    process.env.HOME = savedHome
    rmSync(tempRoot, { recursive: true, force: true })
  })

  function harness() {
    const reportDir = join(tempRoot, 'reports')
    const sandboxRoot = join(tempRoot, 'sandboxes')
    mkdirSync(sandboxRoot)
    const output: string[] = []
    const reportFiles = () => {
      try {
        return readdirSync(reportDir)
      } catch {
        return []
      }
    }
    const readReports = () => reportFiles().map((file) => JSON.parse(readFileSync(join(reportDir, file), 'utf8')) as EvalReport)
    const reportsBeforeRun: Record<number, EvalReport[]> = {}
    const spawn: Spawn = async () => {
      const reply = {
        type: 'result', subtype: 'success', session_id: 's', result: 'Stopped.', total_cost_usd: RUN_COST_USD, num_turns: 1,
      }
      return { exitCode: 0, stdout: JSON.stringify(reply), stderr: '' }
    }
    const log = (line: string) => {
      output.push(line)
      const started = /\(run (\d+)\//.exec(line)
      if (started) reportsBeforeRun[Number(started[1])] = readReports()
    }
    const deps = {
      store: fakeStore, spawn, env: {}, reportDir, publicDir: tempRoot, tempRoot: sandboxRoot,
      log, error: log, prepare: () => {},
    }
    return { deps, output, reportDir, reportFiles, readReports, reportsBeforeRun }
  }

  test('the first case run is on disk before the second case run starts', async () => {
    const { deps, reportsBeforeRun } = harness()
    await runEvals(['--case', CASE, '--runs', '2', '--max-total-usd', String(BUDGET_USD)], deps)
    expect(reportsBeforeRun[1]).toEqual([])
    const interim = reportsBeforeRun[2]!
    expect(interim).toHaveLength(1)
    expect(interim[0]!.runs.map((run) => [run.name, run.run])).toEqual([[CASE, 1]])
    expect(interim[0]!.totalCostUsd).toBeGreaterThan(0)
    expect(interim[0]!.skipped).toEqual([])
  })

  test('the end rewrites the same file with every run and the spend, and logs its path', async () => {
    const { deps, output, reportDir, reportFiles, readReports, reportsBeforeRun } = harness()
    await runEvals(['--case', CASE, '--runs', '2', '--max-total-usd', String(BUDGET_USD)], deps)
    expect(reportFiles()).toHaveLength(1)
    const [final] = readReports()
    expect(final!.runs.map((run) => run.run)).toEqual([1, 2])
    expect(final!.budgetUsd).toBe(BUDGET_USD)
    expect(final!.totalCostUsd).toBeGreaterThan(reportsBeforeRun[2]![0]!.totalCostUsd)
    const path = join(reportDir, reportFiles()[0]!)
    expect(output.at(-1)).toBe(`report: ${path}`)
    expect(output.filter((line) => line.includes(path))).toHaveLength(2)
  })

  test('budget skips are in the final report', async () => {
    const { deps, readReports } = harness()
    const tinyBudget = String(RUN_COST_USD / 2)
    await runEvals(['--case', CASE, '--runs', '2', '--max-total-usd', tinyBudget], deps)
    const [final] = readReports()
    expect(final!.runs.length + final!.skipped.length).toBe(2)
    expect(final!.skipped.length).toBeGreaterThan(0)
  })
})
