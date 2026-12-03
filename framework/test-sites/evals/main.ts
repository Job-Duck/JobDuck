import { parseArgs } from 'node:util'
import { TEST_SITES_PUBLIC_DIR, buildClientIfMissing } from '../main'
import { browserById } from './browsers'
import { EVAL_CASES } from './cases'
import { bunSpawn } from './host'
import { buildReport, caseTable, detailLines, dryRunLines, siteTable, writeReport } from './report'
import { type CaseRun, runCase } from './run'
import { type EvalCase, SKILLS, parseCases } from './schema'
import {
  DEFAULT_BROWSER_ID, DEFAULT_MAX_BUDGET_USD, DEFAULT_MAX_TURNS, DEFAULT_RUNS, ESTIMATED_COST_PER_CASE_USD,
  EVAL_REPORT_DIR,
} from './settings'

export interface EvalFlags {
  cases: string[]
  site?: string
  skill?: string
  dryRun: boolean
  runs: number
  browser: string
  maxTurns: number
  maxBudgetUsd: number
}

function positiveNumber(raw: string | undefined, flag: string, fallback: number, integer: boolean): number {
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {
    throw new Error(`${flag} must be a positive ${integer ? 'whole ' : ''}number, got "${raw}"`)
  }
  return value
}

export function parseEvalFlags(argv: string[]): EvalFlags {
  const { values } = parseArgs({
    args: argv,
    options: {
      'case': { type: 'string', multiple: true },
      'site': { type: 'string' },
      'skill': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'runs': { type: 'string' },
      'browser': { type: 'string', default: DEFAULT_BROWSER_ID },
      'max-turns': { type: 'string' },
      'max-budget-usd': { type: 'string' },
    },
    strict: true,
  })
  if (values.skill !== undefined && !(SKILLS as readonly string[]).includes(values.skill)) {
    throw new Error(`--skill must be one of ${SKILLS.join(', ')}, got "${values.skill}"`)
  }
  return {
    cases: values.case ?? [],
    ...(values.site === undefined ? {} : { site: values.site }),
    ...(values.skill === undefined ? {} : { skill: values.skill }),
    dryRun: values['dry-run'],
    runs: positiveNumber(values.runs, '--runs', DEFAULT_RUNS, true),
    browser: values.browser,
    maxTurns: positiveNumber(values['max-turns'], '--max-turns', DEFAULT_MAX_TURNS, true),
    maxBudgetUsd: positiveNumber(values['max-budget-usd'], '--max-budget-usd', DEFAULT_MAX_BUDGET_USD, false),
  }
}

export function selectCases(cases: EvalCase[], flags: Pick<EvalFlags, 'cases' | 'site' | 'skill'>): EvalCase[] {
  const unknown = flags.cases.filter((name) => !cases.some((evalCase) => evalCase.name === name))
  if (unknown.length > 0) throw new Error(`unknown case(s): ${unknown.join(', ')}`)
  return cases.filter((evalCase) =>
    (flags.cases.length === 0 || flags.cases.includes(evalCase.name))
    && (flags.site === undefined || evalCase.sites.includes(flags.site))
    && (flags.skill === undefined || evalCase.skill === flags.skill))
}

async function main(): Promise<number> {
  const flags = parseEvalFlags(process.argv.slice(2))
  const browser = browserById(flags.browser)
  const cases = selectCases(parseCases(EVAL_CASES), flags)
  if (flags.dryRun) {
    for (const line of dryRunLines(cases, flags.runs, ESTIMATED_COST_PER_CASE_USD)) console.log(line)
    return 0
  }
  if (cases.length === 0) {
    console.error('test-sites eval: no case matches the filters')
    return 1
  }
  buildClientIfMissing(false)
  const startedAt = new Date()
  const runs: CaseRun[] = []
  for (const evalCase of cases) {
    for (let run = 1; run <= flags.runs; run++) {
      console.log(`test-sites eval: ${evalCase.name} (run ${run}/${flags.runs}) on ${browser.id}`)
      runs.push(await runCase(evalCase, {
        browser, publicDir: TEST_SITES_PUBLIC_DIR, spawn: bunSpawn, run,
        maxTurns: flags.maxTurns, maxBudgetUsd: flags.maxBudgetUsd,
      }))
    }
  }
  const path = writeReport(buildReport(runs, browser.id, startedAt), EVAL_REPORT_DIR)
  for (const line of [...detailLines(runs), '', ...caseTable(runs), '', ...siteTable(runs), '', `report: ${path}`]) {
    console.log(line)
  }
  return runs.every((run) => run.pass) ? 0 : 1
}

if (import.meta.main) {
  main().then((code) => process.exit(code), (error: unknown) => {
    console.error(`test-sites eval: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
