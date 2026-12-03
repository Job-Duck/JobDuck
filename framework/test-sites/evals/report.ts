import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PRIVATE_DIR_MODE } from '../../src/paths'
import type { CaseRun } from './run'
import type { EvalCase } from './schema'

const CENTS = 2
const usd = (amount: number) => `$${amount.toFixed(CENTS)}`
const mark = (pass: boolean) => pass ? 'PASS' : 'FAIL'

function table(header: string[], rows: string[][]): string[] {
  const widths = header.map((cell, index) => Math.max(cell.length, ...rows.map((row) => (row[index] ?? '').length)))
  const line = (cells: string[]) => cells.map((cell, index) => cell.padEnd(widths[index]!)).join('  ').trimEnd()
  return [line(header), line(widths.map((width) => '-'.repeat(width))), ...rows.map(line)]
}

export function caseTable(runs: CaseRun[]): string[] {
  return table(['Case', 'Run', 'Skill', 'Sites', 'Result', 'Expectations', 'Turns', 'Cost'], runs.map((run) => [
    run.name, String(run.run), run.skill, run.sites.join(','), mark(run.pass),
    `${run.grade.results.filter((entry) => entry.pass).length}/${run.grade.results.length}`,
    String(run.numTurns), usd(run.costUsd),
  ]))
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

export function dryRunLines(cases: EvalCase[], runs: number, costPerCase: number): string[] {
  return [
    ...table(['Case', 'Skill', 'Sites', 'Turns'], cases.map((evalCase) => [
      evalCase.name, evalCase.skill, evalCase.sites.join(','), String(evalCase.turns.length),
    ])),
    '',
    `${cases.length} case(s) x ${runs} run(s), estimated cost ${usd(cases.length * runs * costPerCase)} `
      + `(${usd(costPerCase)} per case run). Dry run: nothing was run.`,
  ]
}

export interface EvalReport {
  startedAt: string
  browser: string
  totalCostUsd: number
  runs: CaseRun[]
}

export function buildReport(runs: CaseRun[], browser: string, startedAt: Date): EvalReport {
  return { startedAt: startedAt.toISOString(), browser, totalCostUsd: runs.reduce((sum, run) => sum + run.costUsd, 0), runs }
}

export function writeReport(report: EvalReport, dir: string): string {
  mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR_MODE })
  const path = join(dir, `${report.startedAt.replace(/[:.]/g, '-')}.json`)
  writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`)
  return path
}
