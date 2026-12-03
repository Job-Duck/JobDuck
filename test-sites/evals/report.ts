import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRIVATE_DIR_MODE } from '../../src/engine/common/paths'
import { caseRunsThatFit } from './budget'
import type { CaseRun } from './run'
import type { EvalCase } from './schema'

const CENTS = 2
const usd = (amount: number) => `$${amount.toFixed(CENTS)}`
const mark = (pass: boolean) => pass ? 'PASS' : 'FAIL'
const BUDGET_STOP_MARK = ' (budget stop)'
const NO_AMOUNT = '-'

export const SKIP_REASON_BUDGET = 'budget'
export const SKIP_REASON_UNSUPPORTED = 'unsupported'

interface SkippedCaseRun {
  name: string
  skill: EvalCase['skill']
  sites: string[]
  run: number
}

export interface BudgetSkippedRun extends SkippedCaseRun {
  skipped: typeof SKIP_REASON_BUDGET
  remainingUsd: number
}

export interface UnsupportedSkippedRun extends SkippedCaseRun {
  skipped: typeof SKIP_REASON_UNSUPPORTED
  host: string
  missing: string[]
}

export type SkippedRun = BudgetSkippedRun | UnsupportedSkippedRun

const skipDetail = (entry: SkippedRun) => entry.skipped === SKIP_REASON_BUDGET
  ? `${entry.skipped}, ${usd(entry.remainingUsd)} left`
  : `${entry.skipped} on ${entry.host}: ${entry.missing.join(', ')}`

export interface SpendSummary {
  budgetUsd: number
  spentUsd: number
}

function table(header: string[], rows: string[][]): string[] {
  const widths = header.map((cell, index) => Math.max(cell.length, ...rows.map((row) => (row[index] ?? '').length)))
  const line = (cells: string[]) => cells.map((cell, index) => cell.padEnd(widths[index]!)).join('  ').trimEnd()
  return [line(header), line(widths.map((width) => '-'.repeat(width))), ...rows.map(line)]
}

export function caseTable(runs: CaseRun[], skipped: SkippedRun[] = []): string[] {
  return table(['Case', 'Run', 'Skill', 'Sites', 'Result', 'Expectations', 'Turns', 'Cost', 'Total'], [
    ...runs.map((run) => [
      run.name, String(run.run), run.skill, run.sites.join(','),
      `${mark(run.pass)}${run.stoppedByBudget ? BUDGET_STOP_MARK : ''}`,
      `${run.grade.results.filter((entry) => entry.pass).length}/${run.grade.results.length}`,
      String(run.numTurns), usd(run.costUsd), run.runningTotalUsd === undefined ? NO_AMOUNT : usd(run.runningTotalUsd),
    ]),
    ...skipped.map((entry) => [
      entry.name, String(entry.run), entry.skill, entry.sites.join(','),
      `SKIP (${skipDetail(entry)})`, NO_AMOUNT, NO_AMOUNT, NO_AMOUNT, NO_AMOUNT,
    ]),
  ])
}

export function summaryLine(spend: SpendSummary, runCount: number, skippedCount: number): string {
  return `spent ${usd(spend.spentUsd)} of ${usd(spend.budgetUsd)}; ${runCount} run, ${skippedCount} skipped`
}

export function siteTable(runs: CaseRun[]): string[] {
  const sites = [...new Set(runs.flatMap((run) => run.sites))].sort()
  return table(['Site', 'Cases Passed'], sites.map((site) => {
    const mine = runs.filter((run) => run.sites.includes(site))
    return [site, `${mine.filter((run) => run.pass).length}/${mine.length}`]
  }))
}

export function detailLines(runs: CaseRun[]): string[] {
  return runs.flatMap((run) => [
    `${run.name} (run ${run.run}): ${mark(run.pass)}`,
    ...(run.error ? [`  error: ${run.error}`] : []),
    ...run.grade.results.map((entry) => `  ${mark(entry.pass)} ${entry.expectation.kind}: ${entry.reason}`),
  ])
}

export interface DryRunBudget {
  totalUsd: number
  reserveUsd: number
}

export function dryRunLines(cases: EvalCase[], runs: number, costPerCase: number, budget?: DryRunBudget): string[] {
  const caseRuns = cases.length * runs
  return [
    ...table(['Case', 'Skill', 'Sites', 'Turns'], cases.map((evalCase) => [
      evalCase.name, evalCase.skill, evalCase.sites.join(','), String(evalCase.turns.length),
    ])),
    '',
    `${cases.length} case(s) x ${runs} run(s), estimated cost ${usd(caseRuns * costPerCase)} `
      + `(${usd(costPerCase)} per case run). Dry run: nothing was run.`,
    ...(budget === undefined ? [] : [
      `budget ${usd(budget.totalUsd)}: ${caseRunsThatFit(caseRuns, budget.totalUsd, costPerCase, budget.reserveUsd)} of `
        + `${caseRuns} case run(s) fit at the estimate (${usd(budget.reserveUsd)} reserve to start a case run).`,
    ]),
  ]
}

export interface EvalReport {
  startedAt: string
  host: string
  browser: string | null
  budgetUsd: number
  totalCostUsd: number
  runs: CaseRun[]
  skipped: SkippedRun[]
}

export function buildReport(
  runs: CaseRun[], skipped: SkippedRun[], spend: SpendSummary, host: string, browser: string | null, startedAt: Date,
): EvalReport {
  return { startedAt: startedAt.toISOString(), host, browser, budgetUsd: spend.budgetUsd, totalCostUsd: spend.spentUsd, runs, skipped }
}

export function writeReport(report: EvalReport, dir: string): string {
  mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE })
  const path = join(dir, `${report.startedAt.replace(/[:.]/g, '-')}.json`)
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)
  return path
}
