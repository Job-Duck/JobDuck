import { parseArgs } from 'node:util'
import { TEST_SITES_PUBLIC_DIR, buildClientIfMissing } from '../main'
import { browserOption } from '../../src/adapters/headless'
import type { HostAdapter } from '../../src/adapters/host-adapter'
import { FALLBACK_HOST_ID, HOST_DIRECTORY, adapterById } from '../../src/adapters/registry'
import { provideHostDirectory } from '../../src/engine/common/host-directory'
import { MISSING_TOTAL_BUDGET_MESSAGE, TotalBudget } from './budget'
import { EVAL_CASES } from './cases'
import { BILLING_LINES, type Billing, MissingKeyError, type SecretStore, osSecretStore, resolveBilling } from './credentials'
import { type Spawn, bunSpawn, missingForCase } from './host'
import {
  SKIP_REASON_BUDGET, SKIP_REASON_UNSUPPORTED, type SkippedRun, type UnsupportedSkippedRun, buildReport, caseTable, detailLines, dryRunLines, siteTable, summaryLine, writeReport,
} from './report'
import { type CaseRun, runCase } from './run'
import { type EvalCase, SKILLS, parseCases } from './schema'
import {
  CASE_START_RESERVE_USD, DEFAULT_MAX_BUDGET_USD, DEFAULT_MAX_TURNS, DEFAULT_RUNS,
  ESTIMATED_COST_PER_CASE_USD, EVAL_REPORT_DIR, MAX_TOTAL_USD_OPTION, PLAN_LOGIN_OPTION,
} from './settings'

export interface EvalFlags {
  cases: string[]
  site?: string
  skill?: string
  dryRun: boolean
  runs: number
  host: string
  browser?: string
  maxTurns: number
  maxBudgetUsd: number
  maxTotalUsd?: number
  planLogin: boolean
}

type AdapterLookup = (id: string) => HostAdapter

function positiveNumber(raw: string | undefined, option: string, fallback: number, integer: boolean): number
function positiveNumber(raw: string | undefined, option: string, fallback: undefined, integer: boolean): number | undefined
function positiveNumber(raw: string | undefined, option: string, fallback: number | undefined, integer: boolean): number | undefined {
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0 || (integer && !Number.isInteger(value))) {
    throw new Error(`--${option} must be a positive ${integer ? 'whole ' : ''}number, got "${raw}"`)
  }
  return value
}

export function parseEvalFlags(argv: string[], lookup: AdapterLookup = adapterById): EvalFlags {
  const { values } = parseArgs({
    args: argv,
    options: {
      'case': { type: 'string', multiple: true },
      'site': { type: 'string' },
      'skill': { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      'runs': { type: 'string' },
      'host': { type: 'string', default: FALLBACK_HOST_ID },
      'browser': { type: 'string' },
      'max-turns': { type: 'string' },
      'max-budget-usd': { type: 'string' },
      [MAX_TOTAL_USD_OPTION]: { type: 'string' },
      [PLAN_LOGIN_OPTION]: { type: 'boolean', default: false },
    },
    strict: true,
  })
  if (values.skill !== undefined && !(SKILLS as readonly string[]).includes(values.skill)) {
    throw new Error(`--skill must be one of ${SKILLS.join(', ')}, got "${values.skill}"`)
  }
  const maxTotalUsd = positiveNumber(values[MAX_TOTAL_USD_OPTION], MAX_TOTAL_USD_OPTION, undefined, false)
  const browser = values.browser ?? lookup(values.host).browse?.defaultOption
  return {
    cases: values.case ?? [],
    ...(values.site === undefined ? {} : { site: values.site }),
    ...(values.skill === undefined ? {} : { skill: values.skill }),
    dryRun: values['dry-run'],
    runs: positiveNumber(values.runs, 'runs', DEFAULT_RUNS, true),
    host: values.host,
    ...(browser === undefined ? {} : { browser }),
    maxTurns: positiveNumber(values['max-turns'], 'max-turns', DEFAULT_MAX_TURNS, true),
    maxBudgetUsd: positiveNumber(values['max-budget-usd'], 'max-budget-usd', DEFAULT_MAX_BUDGET_USD, false),
    ...(maxTotalUsd === undefined ? {} : { maxTotalUsd }),
    planLogin: values[PLAN_LOGIN_OPTION],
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

export interface HostCases {
  runnable: EvalCase[]
  unsupported: UnsupportedSkippedRun[]
}

export function casesForHost(cases: EvalCase[], adapter: HostAdapter, browser: string | undefined, runs: number): HostCases {
  const runnable: EvalCase[] = []
  const unsupported: UnsupportedSkippedRun[] = []
  for (const evalCase of cases) {
    const missing = missingForCase(adapter, evalCase.turns.length, browser)
    if (missing.length === 0) {
      runnable.push(evalCase)
      continue
    }
    for (let run = 1; run <= runs; run++) {
      unsupported.push({
        name: evalCase.name, skill: evalCase.skill, sites: evalCase.sites, run,
        skipped: SKIP_REASON_UNSUPPORTED, host: adapter.id, missing,
      })
    }
  }
  return { runnable, unsupported }
}

export interface EvalDeps {
  store: SecretStore
  spawn: Spawn
  env: Record<string, string | undefined>
  log: (line: string) => void
  error: (line: string) => void
  prepare: () => void
  publicDir: string
  reportDir: string
  tempRoot?: string
  adapterById?: AdapterLookup
}

const defaultDeps = (): EvalDeps => ({
  store: osSecretStore,
  spawn: bunSpawn,
  env: process.env,
  log: (line) => console.log(line),
  error: (line) => console.error(line),
  prepare: () => buildClientIfMissing(false),
  publicDir: TEST_SITES_PUBLIC_DIR,
  reportDir: EVAL_REPORT_DIR,
})

export async function runEvals(argv: string[], deps: EvalDeps = defaultDeps()): Promise<number> {
  const lookup = deps.adapterById ?? adapterById
  const flags = parseEvalFlags(argv, lookup)
  const adapter = lookup(flags.host)
  const browser = flags.browser === undefined ? undefined : browserOption(adapter, flags.browser).id
  const selected = selectCases(parseCases(EVAL_CASES), flags)
  const { runnable: cases, unsupported } = casesForHost(selected, adapter, browser, flags.runs)
  const unsupportedLines = unsupported.length === 0 ? [] : ['', ...caseTable([], unsupported)]
  if (flags.dryRun) {
    const budget = flags.maxTotalUsd === undefined ? undefined : { totalUsd: flags.maxTotalUsd, reserveUsd: CASE_START_RESERVE_USD }
    for (const line of [...dryRunLines(cases, flags.runs, ESTIMATED_COST_PER_CASE_USD, budget), ...unsupportedLines]) deps.log(line)
    return 0
  }
  if (selected.length === 0) {
    deps.error('test-sites eval: no case matches the filters')
    return 1
  }
  if (cases.length === 0) {
    for (const line of unsupportedLines.slice(1)) deps.log(line)
    return 1
  }
  if (flags.maxTotalUsd === undefined) {
    deps.error(MISSING_TOTAL_BUDGET_MESSAGE)
    return 1
  }
  let billing: Billing
  try {
    billing = await resolveBilling({ planLogin: flags.planLogin, env: deps.env, store: deps.store })
  } catch (caught) {
    if (!(caught instanceof MissingKeyError)) throw caught
    deps.error(caught.message)
    return 1
  }
  deps.log(BILLING_LINES[billing.mode])
  deps.prepare()
  const startedAt = new Date()
  const budget = new TotalBudget(flags.maxTotalUsd)
  const runs: CaseRun[] = []
  const skipped: SkippedRun[] = [...unsupported]
  let budgetStopped = false
  let reportPath: string | undefined
  const saveReport = () => {
    const spend = { budgetUsd: budget.totalUsd, spentUsd: budget.spentUsd }
    const path = writeReport(buildReport(runs, skipped, spend, adapter.id, browser ?? null, startedAt), deps.reportDir)
    if (reportPath === undefined) deps.log(`test-sites eval: writing the report to ${path} after each case run`)
    reportPath = path
    return { path, spend }
  }
  for (const evalCase of cases) {
    for (let run = 1; run <= flags.runs; run++) {
      budgetStopped ||= !budget.canStart(CASE_START_RESERVE_USD)
      if (budgetStopped) {
        skipped.push({
          name: evalCase.name, skill: evalCase.skill, sites: evalCase.sites, run,
          skipped: SKIP_REASON_BUDGET, remainingUsd: budget.remainingUsd,
        })
        continue
      }
      deps.log(`test-sites eval: ${evalCase.name} (run ${run}/${flags.runs}) on ${browser ?? adapter.id}`)
      const caseRun = await runCase(evalCase, {
        adapter, ...(browser === undefined ? {} : { browser }), publicDir: deps.publicDir, spawn: deps.spawn, run, env: deps.env, hostEnv: billing.hostEnv,
        unsetEnv: billing.unsetEnv, budget, maxTurns: flags.maxTurns, maxBudgetUsd: flags.maxBudgetUsd,
        ...(deps.tempRoot === undefined ? {} : { tempRoot: deps.tempRoot }),
      })
      runs.push({ ...caseRun, runningTotalUsd: budget.spentUsd })
      saveReport()
    }
  }
  const { path, spend } = saveReport()
  for (const line of [
    ...detailLines(runs), '', ...caseTable(runs, skipped), '', ...siteTable(runs), '',
    summaryLine(spend, runs.length, skipped.length), `report: ${path}`,
  ]) {
    deps.log(line)
  }
  return skipped.length === 0 && runs.every((run) => run.pass) ? 0 : 1
}

if (import.meta.main) {
  provideHostDirectory(HOST_DIRECTORY)
  runEvals(process.argv.slice(2)).then((code) => process.exit(code), (error: unknown) => {
    console.error(`test-sites eval: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
