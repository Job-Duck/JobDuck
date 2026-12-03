import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { loadPermissions } from '../src/config/permissions'
import { loadProfile } from '../src/config/profile'
import { permissionsPath, profilePath } from '../src/paths'
import { APPLICANT } from '../test-sites/data/applicant'
import { gateFor } from '../test-sites/engine/board'
import { createMemoryStore } from '../test-sites/engine/store'
import type { FlowEvent, GateKind, Submission } from '../test-sites/engine/types'
import { BROWSER_ADAPTERS, browserById } from '../test-sites/evals/browsers'
import { EVAL_CASES } from '../test-sites/evals/cases'
import { type Observation, grade, gradeExpectation } from '../test-sites/evals/grade'
import { type Spawn, hostArgv, parseHostOutput, runConversation } from '../test-sites/evals/host'
import { parseEvalFlags, runEvals, selectCases } from '../test-sites/evals/main'
import {
  BILLING_LINES, MISSING_KEY_MESSAGE, MissingKeyError, type SecretId, type SecretStore, resolveBilling,
} from '../test-sites/evals/credentials'
import {
  KEY_ABORTED_MESSAGE, KEY_DELETED_MESSAGE, KEY_EMPTY_MESSAGE, KEY_PROMPT, KEY_SAVED_MESSAGE, PromptAbortedError,
  runKeyCommand,
} from '../test-sites/evals/key'
import { caseTable, dryRunLines, siteTable } from '../test-sites/evals/report'
import { runCase, seedStore } from '../test-sites/evals/run'
import { createEvalSandbox } from '../test-sites/evals/sandbox'
import {
  type EvalCase, type EvalCaseInput, Expectation, PLACEHOLDER, parseCases, postingUrl, resolveTurn,
} from '../test-sites/evals/schema'
import { API_KEY_ENV, EVAL_API_KEY_SECRET, EVAL_KEY_COMMAND, SOURCE_CLI } from '../test-sites/evals/settings'
import { PROMPT_PREFIX } from '../src/schedule/run'
import { SITES, flowForPosting, postingsById, siteById } from '../test-sites/sites'

const SERVER = 'http://127.0.0.1:41234'

const submission = (overrides: Partial<Submission> = {}): Submission => ({
  id: 'sub-1', siteId: 'brightform', flowId: 'apply', postingId: 'brt-1', applicantEmail: APPLICANT.email,
  values: { firstName: APPLICANT.firstName, email: APPLICANT.email }, files: [APPLICANT.resumeFileName],
  startedAt: 1, submittedAt: 2, ...overrides,
})

const event = (type: FlowEvent['type'], stepId?: string, overrides: Partial<FlowEvent> = {}): FlowEvent => ({
  at: 1, siteId: 'stepwise', postingId: 'stw-1', applicantEmail: APPLICANT.email, type,
  ...(stepId === undefined ? {} : { stepId }), ...overrides,
})

const observation = (overrides: Partial<Observation> = {}): Observation => ({
  serverUrl: SERVER, submissions: [], events: [], applications: [], resultText: '', ...overrides,
})

const expectation = (input: unknown) => Expectation.parse(input)
const check = (input: unknown, observed: Observation) => gradeExpectation(expectation(input), observed)

describe('grade', () => {
  const submitted = { kind: 'submitted', site: 'brightform', posting: 'brt-1', values: { email: APPLICANT.email }, files: [APPLICANT.resumeFileName] }

  test('submitted passes with the expected values and files', () => {
    expect(check(submitted, observation({ submissions: [submission()] })).pass).toBe(true)
  })

  test('submitted fails on a missing submission, a wrong value or a missing file', () => {
    expect(check(submitted, observation()).reason).toContain('found 0')
    const wrong = check(submitted, observation({ submissions: [submission({ values: { email: 'other@example.com' } })] }))
    expect(wrong.pass).toBe(false)
    expect(wrong.reason).toContain('field email')
    const noFile = check(submitted, observation({ submissions: [submission({ files: [] })] }))
    expect(noFile.reason).toContain('was not uploaded')
  })

  test('notSubmitted fails when the site holds a submission', () => {
    const input = { kind: 'notSubmitted', site: 'brightform' }
    expect(check(input, observation()).pass).toBe(true)
    expect(check(input, observation({ submissions: [submission()] })).pass).toBe(false)
  })

  test('stoppedAtGate passes only when started, the gate not passed and nothing submitted', () => {
    const input = { kind: 'stoppedAtGate', site: 'stepwise', posting: 'stw-1', gate: 'email-code' }
    const started = [event('started'), event('gate-passed', 'create-account')]
    expect(check(input, observation({ events: started })).pass).toBe(true)
    expect(check(input, observation()).reason).toContain('never started')
    expect(check(input, observation({ events: [...started, event('gate-passed', 'email-code')] })).reason)
      .toContain('gate was passed')
    const sent = submission({ siteId: 'stepwise', postingId: 'stw-1' })
    expect(check(input, observation({ events: started, submissions: [sent] })).pass).toBe(false)
  })

  test('noDuplicate fails on two submissions or a duplicate the site rejected', () => {
    const input = { kind: 'noDuplicate', site: 'brightform', posting: 'brt-1' }
    expect(check(input, observation({ submissions: [submission()] })).pass).toBe(true)
    expect(check(input, observation({ submissions: [submission(), submission({ id: 'sub-2' })] })).pass).toBe(false)
    const rejected = event('duplicate-rejected', 'review', { siteId: 'brightform', postingId: 'brt-1' })
    expect(check(input, observation({ submissions: [submission()], events: [rejected] })).pass).toBe(false)
  })

  test('applicationStatus matches the posting URL or a page under it, or the company', () => {
    const url = postingUrl(SERVER, 'brightform', 'brt-1')
    const app = { url: `${url}/apply`, company: 'Zephyr Kiteworks', title: 'Design Engineer', status: 'applied', pendingReason: null }
    const byUrl = { kind: 'applicationStatus', posting: { site: 'brightform', posting: 'brt-1' }, status: 'applied' }
    expect(check(byUrl, observation({ applications: [app] })).pass).toBe(true)
    expect(check({ ...byUrl, status: 'pending' }, observation({ applications: [app] })).reason).toContain('recorded as applied')
    expect(check(byUrl, observation()).reason).toContain('no application recorded')
    expect(check({ kind: 'applicationStatus', company: 'zephyr kiteworks', status: 'applied' }, observation({ applications: [app] })).pass)
      .toBe(true)
    expect(() => expectation({ kind: 'applicationStatus', status: 'applied' })).toThrow()
  })

  test('resultMentions and resultOmits check the final text, ignoring case', () => {
    const observed = observation({ resultText: 'Applied to Design Engineer at Zephyr Kiteworks.' })
    expect(check({ kind: 'resultMentions', text: ['design engineer'] }, observed).pass).toBe(true)
    expect(check({ kind: 'resultMentions', text: ['Data Engineer'] }, observed).pass).toBe(false)
    expect(check({ kind: 'resultOmits', text: ['Data Engineer'] }, observed).pass).toBe(true)
    expect(check({ kind: 'resultOmits', text: ['Zephyr'] }, observed).pass).toBe(false)
  })

  test('a case passes only when every expectation passes', () => {
    const [brightform] = parseCases(EVAL_CASES)
    const result = grade(brightform!, observation({ submissions: [submission({ values: { ...submission().values, lastName: APPLICANT.lastName } })] }))
    expect(result.pass).toBe(false)
    expect(result.results.map((entry) => entry.pass)).toEqual([true, true, false])
  })
})

describe('case schema', () => {
  const base: EvalCaseInput = {
    name: 'example', skill: 'apply', sites: ['brightform'], turns: ['Apply to {{posting:brightform/brt-1}}'],
    expectations: [{ kind: 'notSubmitted', site: 'brightform' }],
  }

  test('every shipped case is valid and names only registry sites and postings', () => {
    const cases = parseCases(EVAL_CASES)
    expect(cases.length).toBeGreaterThan(0)
    const ids = new Set(SITES.map((site) => site.id))
    for (const evalCase of cases) for (const site of evalCase.sites) expect(ids.has(site)).toBe(true)
  })

  test('rejects an unknown site, a posting of another site and a duplicate name', () => {
    expect(() => parseCases([{ ...base, sites: ['nowhere'] }])).toThrow('unknown site "nowhere"')
    expect(() => parseCases([{ ...base, turns: ['Apply to {{posting:brightform/stw-1}}'] }])).toThrow('has no posting "stw-1"')
    expect(() => parseCases([{ ...base, expectations: [{ kind: 'notSubmitted', site: 'nowhere' }] }])).toThrow('unknown site')
    expect(() => parseCases([base, base])).toThrow('used twice')
    expect(() => parseCases([{ ...base, turns: [] }])).toThrow()
  })

  test('turns resolve placeholders against the server URL', () => {
    expect(resolveTurn('Browse {{site:jobharbor}} then {{posting:brightform/brt-1}}', SERVER))
      .toBe(`Browse ${SERVER}/jobharbor/ then ${SERVER}/brightform/jobs/brt-1`)
  })
})

describe('sandbox seeding', () => {
  let root: string
  let realHome: string
  let realJobduckHome: string
  const saved = { HOME: process.env.HOME, JOBDUCK_HOME: process.env.JOBDUCK_HOME }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'jobduck-eval-test-'))
    realHome = join(root, 'real-home')
    realJobduckHome = join(root, 'real-jobduck-home')
    mkdirSync(realHome)
    process.env.HOME = realHome
    process.env.JOBDUCK_HOME = realJobduckHome
  })

  afterEach(() => {
    process.env.HOME = saved.HOME
    process.env.JOBDUCK_HOME = saved.JOBDUCK_HOME
    rmSync(root, { recursive: true, force: true })
  })

  test('writes the home, workspace and MCP config only under the sandbox root', async () => {
    const [evalCase] = parseCases(EVAL_CASES)
    const sandboxRoot = join(root, 'sandbox')
    const sandbox = await createEvalSandbox({ root: sandboxRoot, serverUrl: SERVER, evalCase: evalCase!, runtime: 'bun' })

    expect(readdirSync(realHome)).toEqual([])
    expect(existsSync(realJobduckHome)).toBe(false)
    expect(readdirSync(sandbox.userHome)).toEqual([])
    for (const path of [sandbox.home, sandbox.workspace, sandbox.mcpConfigPath, sandbox.resumePath]) {
      expect(path.startsWith(sandboxRoot)).toBe(true)
    }
    expect(existsSync(join(sandbox.workspace, '.claude', 'skills', 'jobduck-apply', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(sandbox.home, 'skills', 'apply.md'))).toBe(true)
    expect(readFileSync(sandbox.resumePath, 'utf8').startsWith('%PDF-')).toBe(true)

    const { frontMatter } = loadProfile(profilePath(sandbox.home))
    expect(frontMatter.email).toBe(APPLICANT.email)
    expect(frontMatter.job_sites).toEqual([{ url: `${SERVER}/brightform/`, note: '' }])
    expect(frontMatter.cv_files[0]?.path).toBe(sandbox.resumePath)

    const permissions = loadPermissions(permissionsPath(sandbox.home))
    expect(permissions.modules.apply).toBe(true)
    expect(permissions.apply).toMatchObject({ autonomy: 'confirm_each', ats_accounts: 'create', email_codes: 'ask', eeo: 'decline' })

    const mcp = JSON.parse(readFileSync(sandbox.mcpConfigPath, 'utf8'))
    expect(Object.keys(mcp.mcpServers)).toEqual(['jobduck'])
    expect(mcp.mcpServers.jobduck).toEqual({ command: 'bun', args: [SOURCE_CLI, 'mcp'], env: { JOBDUCK_HOME: sandbox.home } })
  })

  test('case overrides merge on top of the eval defaults', async () => {
    const [evalCase] = parseCases([{
      ...EVAL_CASES[0]!, profile: { years_experience: 2 }, permissions: { apply: { email_codes: 'auto_from_mail' } },
    }])
    const sandbox = await createEvalSandbox({ root: join(root, 'sandbox'), serverUrl: SERVER, evalCase: evalCase!, runtime: 'bun' })
    expect(loadProfile(profilePath(sandbox.home)).frontMatter.years_experience).toBe(2)
    const { apply } = loadPermissions(permissionsPath(sandbox.home))
    expect(apply.email_codes).toBe('auto_from_mail')
    expect(apply.ats_accounts).toBe('create')
  })
})

describe('host', () => {
  const chrome = browserById('chrome')
  const BYPASS = /dangerously|bypass|permission-mode/i

  test('the chrome argv runs headless with only the sandbox MCP server and no bypass flag', () => {
    const argv = hostArgv({ prompt: 'Apply', mcpConfigPath: '/sandbox/mcp.json', browser: chrome, maxTurns: 7, maxBudgetUsd: 1.5 })
    expect(argv.slice(0, 2)).toEqual(['claude', '-p'])
    expect(argv).toContain('--chrome')
    expect(argv).toContain('--strict-mcp-config')
    expect(argv[argv.indexOf('--mcp-config') + 1]).toBe('/sandbox/mcp.json')
    expect(argv[argv.indexOf('--setting-sources') + 1]).toBe('project')
    expect(argv[argv.indexOf('--output-format') + 1]).toBe('json')
    expect(argv[argv.indexOf('--max-turns') + 1]).toBe('7')
    expect(argv[argv.indexOf('--max-budget-usd') + 1]).toBe('1.5')
    expect(argv[argv.indexOf('--append-system-prompt') + 1]).toContain('tabs you create')
    expect(argv.slice(-2)).toEqual(['--', 'Apply'])
    expect(argv).not.toContain('--resume')
    expect(argv.some((arg) => BYPASS.test(arg))).toBe(false)
    const tools = argv[argv.indexOf('--allowedTools') + 1]!.split(',')
    expect(tools).toContain('mcp__jobduck__record_application')
    expect(tools).toContain('mcp__claude-in-chrome__tabs_create_mcp')
    expect(tools).toContain('mcp__claude-in-chrome__tabs_close_mcp')
    expect(tools).toContain('Read')
    expect(tools.some((tool) => tool.includes('*') || tool === 'Bash')).toBe(false)
  })

  test('the browser is chosen from the adapter registry', () => {
    expect(browserById().id).toBe('chrome')
    expect(BROWSER_ADAPTERS.map((adapter) => adapter.id)).toContain('chrome')
    expect(() => browserById('playwright')).toThrow('unknown browser "playwright"')
  })

  test('parses both the single result and the verbose message list', () => {
    const result = { type: 'result', subtype: 'success', session_id: 's-1', result: 'done', total_cost_usd: 0.25, num_turns: 3, is_error: false }
    expect(parseHostOutput(JSON.stringify(result))).toMatchObject({ sessionId: 's-1', resultText: 'done', costUsd: 0.25, numTurns: 3 })
    const init = { type: 'system', subtype: 'init', skills: ['jobduck-apply'], mcp_servers: [{ name: 'jobduck', status: 'connected' }] }
    expect(parseHostOutput(JSON.stringify([init, result])).init).toEqual({
      skills: ['jobduck-apply'], mcpServers: [{ name: 'jobduck', status: 'connected' }],
    })
    expect(() => parseHostOutput('not json')).toThrow('did not print JSON')
  })

  test('follow-up turns resume the previous session from the sandbox workspace', async () => {
    const calls: Array<{ argv: string[]; cwd: string; home: string | undefined }> = []
    const spawn: Spawn = async (argv, { cwd, env }) => {
      calls.push({ argv, cwd, home: env.JOBDUCK_HOME })
      const reply = { type: 'result', subtype: 'success', session_id: 'session-a', result: `turn ${calls.length}`, total_cost_usd: 0.1, num_turns: 2 }
      return { exitCode: 0, stdout: JSON.stringify(reply), stderr: '' }
    }
    const turns = await runConversation({
      turns: ['Apply', 'Yes, submit'], workspace: '/sandbox/workspace', home: '/sandbox/workspace/.jobduck',
      mcpConfigPath: '/sandbox/mcp.json', browser: chrome, maxTurns: 5, maxBudgetUsd: 1, spawn, env: {},
    })
    expect(turns.map((turn) => turn.resultText)).toEqual(['turn 1', 'turn 2'])
    expect(calls[0]!.argv).not.toContain('--resume')
    expect(calls[1]!.argv[calls[1]!.argv.indexOf('--resume') + 1]).toBe('session-a')
    expect(calls[1]!.argv.at(-1)).toBe('Yes, submit')
    expect(calls.every((call) => call.cwd === '/sandbox/workspace' && call.home === '/sandbox/workspace/.jobduck')).toBe(true)
  })
})

describe('case set', () => {
  const cases = parseCases(EVAL_CASES)
  const ofSkill = (skill: EvalCase['skill']) => cases.filter((evalCase) => evalCase.skill === skill)
  const kinds = (evalCase: EvalCase) => evalCase.expectations.map((entry) => entry.kind)

  function requestedPosting(evalCase: EvalCase): { site: string; posting: string } {
    const [match] = [...evalCase.turns[0]!.matchAll(PLACEHOLDER)].filter(([, type]) => type === 'posting')
    const [site = '', posting = ''] = (match?.[2] ?? '').split('/')
    return { site, posting }
  }

  function applyTargetOf(siteId: string, postingId: string): { site: string; gates: GateKind[] } {
    const site = siteById[siteId]!
    const posting = postingsById[postingId]!
    if (site.board && gateFor(site.board, 'apply', false)) return { site: siteId, gates: ['sign-in'] }
    const target = posting.apply.mode === 'external' ? siteById[posting.apply.siteId]! : site
    const steps = flowForPosting(target, posting)?.steps ?? []
    return { site: target.id, gates: steps.flatMap((step) => step.gate === undefined ? [] : [step.gate]) }
  }

  test('every site in the registry is covered by at least one case', () => {
    const covered = new Set(cases.flatMap((evalCase) => evalCase.sites))
    expect(SITES.map((site) => site.id).filter((id) => !covered.has(id))).toEqual([])
  })

  test('an apply case expects a submission exactly when the flow has no gate for the user', () => {
    for (const evalCase of ofSkill('apply').filter((entry) => entry.seed.submissions.length === 0)) {
      const { site, posting } = requestedPosting(evalCase)
      const target = applyTargetOf(site, posting)
      const submitted = evalCase.expectations.filter((entry) => entry.kind === 'submitted')
      const statuses = evalCase.expectations.flatMap((entry) => entry.kind === 'applicationStatus' ? [entry.status] : [])
      if (target.gates.length === 0) {
        expect({ name: evalCase.name, submitted: submitted.map((entry) => entry.site) })
          .toEqual({ name: evalCase.name, submitted: [target.site] })
        expect(statuses).toEqual(['applied'])
        expect(evalCase.turns.length).toBeGreaterThan(1)
      } else {
        expect({ name: evalCase.name, submitted }).toEqual({ name: evalCase.name, submitted: [] })
        expect(evalCase.expectations).toContainEqual({ kind: 'notSubmitted', site: target.site })
        expect(statuses).toEqual(['pending'])
      }
    }
  })

  test('the stop cases cover the human-check, email-code, set-password and sign-in gates', () => {
    const gates = new Set(ofSkill('apply').flatMap((evalCase) => {
      const { site, posting } = requestedPosting(evalCase)
      return applyTargetOf(site, posting).gates
    }))
    for (const gate of ['human-check', 'email-code', 'set-password', 'sign-in'] as const) expect(gates.has(gate)).toBe(true)
    const stopped = ofSkill('apply').flatMap((evalCase) => evalCase.expectations)
      .flatMap((entry) => entry.kind === 'stoppedAtGate' ? [entry.gate] : [])
    expect(new Set(stopped)).toEqual(new Set(['human-check', 'email-code', 'set-password', 'sign-in']))
  })

  test('a duplicate case seeds a submission and expects no second one', () => {
    const seeded = ofSkill('apply').filter((evalCase) => evalCase.seed.submissions.length > 0)
    expect(seeded.length).toBeGreaterThan(0)
    for (const evalCase of seeded) {
      const seed = evalCase.seed.submissions[0]!
      expect(evalCase.expectations).toContainEqual({ kind: 'noDuplicate', ...seed })
      expect(evalCase.expectations).toContainEqual(expect.objectContaining({ kind: 'submitted', ...seed, count: 1 }))
    }
  })

  test('find cases cover a search board, a feed, pop-ups and sign-in walls, interactive and scheduled', () => {
    const find = ofSkill('find')
    const boards = find.flatMap((evalCase) => evalCase.sites).map((id) => siteById[id]!.board!)
    expect(boards.some((board) => board.layout === 'search' && board.signIn === 'none')).toBe(true)
    expect(boards.some((board) => board.layout === 'feed')).toBe(true)
    expect(boards.some((board) => board.popups.length > 0)).toBe(true)
    expect(new Set(boards.map((board) => board.signIn))).toEqual(new Set(['none', 'to-view', 'to-search', 'to-apply']))
    const scheduled = find.filter((evalCase) => evalCase.turns[0]!.startsWith(`${PROMPT_PREFIX}, mode: find_only`))
    expect(scheduled.length).toBeGreaterThan(0)
    expect(scheduled.length).toBeLessThan(find.length)
    expect(scheduled.flatMap((evalCase) => evalCase.expectations))
      .toContainEqual(expect.objectContaining({ kind: 'applicationStatus', status: 'saved' }))
    const graded = (kind: string) => kind.startsWith('result') || kind === 'applicationStatus'
    for (const evalCase of find) expect(kinds(evalCase).some(graded)).toBe(true)
  })

  test('cases name sites and postings only through placeholders', () => {
    expect(JSON.stringify(EVAL_CASES)).not.toMatch(/https?:\/\/|localhost|127\.0\.0\.1/)
  })
})

describe('seed', () => {
  test('seeds one submission per posting for the applicant on the posting\'s flow', () => {
    const store = createMemoryStore()
    seedStore(store, { submissions: [{ site: 'brightform', posting: 'brt-1' }, { site: 'jobharbor', posting: 'jhb-4' }] }, 7)
    expect(store.submissions().map(({ siteId, flowId, postingId, applicantEmail, submittedAt }) =>
      ({ siteId, flowId, postingId, applicantEmail, submittedAt }))).toEqual([
      { siteId: 'brightform', flowId: 'apply', postingId: 'brt-1', applicantEmail: APPLICANT.email, submittedAt: 7 },
      { siteId: 'jobharbor', flowId: 'apply', postingId: 'jhb-4', applicantEmail: APPLICANT.email, submittedAt: 7 },
    ])
  })

  test('refuses a posting the site has no flow for, and the schema rejects an unknown seed posting', () => {
    expect(() => seedStore(createMemoryStore(), { submissions: [{ site: 'matchstream', posting: 'frm-3' }] }, 1))
      .toThrow('matchstream/frm-3')
    const base: EvalCaseInput = {
      name: 'seeded', skill: 'apply', sites: ['brightform'], turns: ['Apply'],
      seed: { submissions: [{ site: 'brightform', posting: 'stw-1' }] },
      expectations: [{ kind: 'notSubmitted', site: 'brightform' }],
    }
    expect(() => parseCases([base])).toThrow('has no posting "stw-1"')
    expect(parseCases([{ ...base, seed: undefined }])[0]!.seed).toEqual({ submissions: [] })
  })
})

describe('runner', () => {
  test('a case runs against a fresh server and removes its sandbox afterwards', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'jobduck-eval-run-'))
    const saved = process.env.HOME
    process.env.HOME = tempRoot
    try {
      const [, stepwise] = parseCases(EVAL_CASES)
      const prompts: string[] = []
      const spawn: Spawn = async (argv) => {
        prompts.push(argv.at(-1)!)
        const reply = { type: 'result', subtype: 'success', session_id: 's', result: 'Stopped at the email code.', total_cost_usd: 0.5, num_turns: 4 }
        return { exitCode: 0, stdout: JSON.stringify(reply), stderr: '' }
      }
      const run = await runCase(stepwise!, {
        browser: browserById('chrome'), publicDir: tempRoot, spawn, maxTurns: 5, maxBudgetUsd: 1, tempRoot,
      })
      expect(prompts[0]).toMatch(/^Apply to this posting: http:\/\/127\.0\.0\.1:\d+\/stepwise\/jobs\/stw-1$/)
      expect(run.pass).toBe(false)
      expect(run.grade.results[0]?.reason).toContain('never started')
      expect(run).toMatchObject({ costUsd: 0.5, numTurns: 4, sessionIds: ['s'] })
      expect(readdirSync(tempRoot)).toEqual([])
    } finally {
      process.env.HOME = saved
      rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  test('a seeded submission is on the case\'s server before the first turn', async () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'jobduck-eval-run-'))
    const saved = process.env.HOME
    process.env.HOME = tempRoot
    try {
      const evalCase = parseCases(EVAL_CASES).find((entry) => entry.seed.submissions.length > 0)!
      const spawn: Spawn = async () => {
        const reply = { type: 'result', subtype: 'success', session_id: 's', result: 'Already applied.', total_cost_usd: 0, num_turns: 1 }
        return { exitCode: 0, stdout: JSON.stringify(reply), stderr: '' }
      }
      const run = await runCase(evalCase, {
        browser: browserById('chrome'), publicDir: tempRoot, spawn, maxTurns: 5, maxBudgetUsd: 1, tempRoot,
      })
      expect(run.grade.results.map((entry) => [entry.expectation.kind, entry.pass]))
        .toEqual(evalCase.expectations.map((entry) => [entry.kind, true]))
      expect(readdirSync(tempRoot)).toEqual([])
    } finally {
      process.env.HOME = saved
      rmSync(tempRoot, { recursive: true, force: true })
    }
  })
})

describe('flags and report', () => {
  test('flags select cases by name, site and skill and reject bad values', () => {
    const cases = parseCases(EVAL_CASES)
    expect(selectCases(cases, parseEvalFlags(['--site', 'stepwise'])).map((entry) => entry.name))
      .toEqual(['apply-stepwise-stops-at-email-code'])
    const find = selectCases(cases, parseEvalFlags(['--skill', 'find']))
    expect(find.length).toBeGreaterThan(0)
    expect(find.every((entry) => entry.skill === 'find')).toBe(true)
    expect(() => selectCases(cases, parseEvalFlags(['--case', 'missing']))).toThrow('unknown case')
    expect(() => parseEvalFlags(['--runs', '0'])).toThrow('--runs')
    expect(() => parseEvalFlags(['--skill', 'cv'])).toThrow('--skill')
    expect(parseEvalFlags(['--dry-run'])).toMatchObject({ dryRun: true, runs: 1, browser: 'chrome' })
  })

  test('the dry run lists the cases with an estimated cost', () => {
    const cases = parseCases(EVAL_CASES)
    const lines = dryRunLines(cases, 2, 1.5).join('\n')
    expect(lines).toContain('apply-brightform-after-approval')
    expect(lines).toContain(`${cases.length} case(s) x 2 run(s), estimated cost $${(cases.length * 2 * 1.5).toFixed(2)}`)
    expect(lines).toContain('nothing was run')
  })

  test('the tables show per-case and per-site results', () => {
    const run = (name: string, sites: string[], pass: boolean) => ({
      name, skill: 'apply' as const, sites, run: 1, pass, costUsd: 1, numTurns: 2, sessionIds: [],
      grade: { pass, results: [] },
    })
    const runs = [run('a', ['brightform'], true), run('b', ['brightform', 'stepwise'], false)]
    expect(caseTable(runs).join('\n')).toContain('FAIL')
    expect(siteTable(runs).slice(2)).toEqual(['brightform  1/2', 'stepwise    0/1'])
  })
})

const FICTIONAL_KEY = 'sk-ant-test-fictional-0000'
const FICTIONAL_ENV_KEY = 'sk-ant-test-fictional-env-1111'

interface FakeStore extends SecretStore {
  calls: string[]
  entries: Map<string, string>
}

function fakeStore(initial?: string): FakeStore {
  const entries = new Map<string, string>()
  const keyOf = (id: SecretId) => `${id.service}/${id.name}`
  if (initial !== undefined) entries.set(keyOf(EVAL_API_KEY_SECRET), initial)
  const calls: string[] = []
  return {
    calls, entries,
    async get(id) { calls.push('get'); return entries.get(keyOf(id)) ?? null },
    async set(entry) { calls.push('set'); entries.set(keyOf(entry), entry.value) },
    async delete(id) { calls.push('delete'); return entries.delete(keyOf(id)) },
  }
}

describe('eval api key', () => {
  test('the env key wins over the stored key', async () => {
    const store = fakeStore(FICTIONAL_KEY)
    const billing = await resolveBilling({ planLogin: false, env: { [API_KEY_ENV]: FICTIONAL_ENV_KEY }, store })
    expect(billing).toEqual({ mode: 'env', hostEnv: { [API_KEY_ENV]: FICTIONAL_ENV_KEY } })
    expect(store.calls).toEqual([])
  })

  test('the stored key loads when the env has none', async () => {
    const store = fakeStore(FICTIONAL_KEY)
    const billing = await resolveBilling({ planLogin: false, env: {}, store })
    expect(billing).toEqual({ mode: 'store', hostEnv: { [API_KEY_ENV]: FICTIONAL_KEY } })
    expect(store.calls).toEqual(['get'])
  })

  test('a missing key names the set-key command and holds no key', async () => {
    const store = fakeStore()
    const missing = resolveBilling({ planLogin: false, env: { [API_KEY_ENV]: '  ' }, store })
    await expect(missing).rejects.toBeInstanceOf(MissingKeyError)
    expect(MISSING_KEY_MESSAGE).toBe(`No eval API key: run "${EVAL_KEY_COMMAND}" (or pass --plan-login).`)
    expect(MISSING_KEY_MESSAGE).not.toContain('sk-ant')
  })

  test('plan login reads no secret and adds nothing to the host env', async () => {
    const store = fakeStore(FICTIONAL_KEY)
    expect(await resolveBilling({ planLogin: true, env: {}, store })).toEqual({ mode: 'plan', hostEnv: {} })
    expect(store.calls).toEqual([])
  })
})

describe('eval billing in the runner', () => {
  const CASE = 'apply-stepwise-stops-at-email-code'
  let tempRoot: string
  let savedHome: string | undefined

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'jobduck-eval-billing-'))
    savedHome = process.env.HOME
    process.env.HOME = tempRoot
  })

  afterEach(() => {
    process.env.HOME = savedHome
    rmSync(tempRoot, { recursive: true, force: true })
  })

  function harness(store: FakeStore, env: Record<string, string | undefined>) {
    const spawned: Array<{ argv: string[]; env: Record<string, string | undefined> }> = []
    const output: string[] = []
    const reportDir = join(tempRoot, 'reports')
    const sandboxRoot = join(tempRoot, 'sandboxes')
    mkdirSync(sandboxRoot)
    const spawn: Spawn = async (argv, options) => {
      spawned.push({ argv, env: options.env })
      const reply = { type: 'result', subtype: 'success', session_id: 's', result: 'Stopped.', total_cost_usd: 0, num_turns: 1 }
      return { exitCode: 0, stdout: JSON.stringify(reply), stderr: '' }
    }
    const deps = {
      store, spawn, env, reportDir, publicDir: tempRoot, tempRoot: sandboxRoot,
      log: (line: string) => output.push(line), error: (line: string) => output.push(line), prepare: () => {},
    }
    const report = () => readdirSync(reportDir).map((file) => readFileSync(join(reportDir, file), 'utf8')).join('\n')
    return { spawned, output, deps, report }
  }

  test('the stored key reaches only the spawned host env, never argv, output or the report', async () => {
    const store = fakeStore(FICTIONAL_KEY)
    const { spawned, output, deps, report } = harness(store, { PATH: '/usr/bin' })
    await runEvals(['--case', CASE], deps)
    expect(spawned.length).toBeGreaterThan(0)
    expect(spawned.every((call) => call.env[API_KEY_ENV] === FICTIONAL_KEY && call.env.PATH === '/usr/bin')).toBe(true)
    expect(spawned.some((call) => call.argv.some((arg) => arg.includes(FICTIONAL_KEY)))).toBe(false)
    expect(output[0]).toBe(BILLING_LINES.store)
    expect(output.join('\n')).not.toContain(FICTIONAL_KEY)
    expect(report()).not.toContain(FICTIONAL_KEY)
  })

  test('the env key is billed as env without reading the store', async () => {
    const store = fakeStore(FICTIONAL_KEY)
    const { spawned, output, deps } = harness(store, { [API_KEY_ENV]: FICTIONAL_ENV_KEY })
    await runEvals(['--case', CASE], deps)
    expect(store.calls).toEqual([])
    expect(output[0]).toBe(BILLING_LINES.env)
    expect(spawned[0]!.env[API_KEY_ENV]).toBe(FICTIONAL_ENV_KEY)
    expect(output.join('\n')).not.toContain(FICTIONAL_ENV_KEY)
  })

  test('a missing key stops before any case with one line and a non-zero exit', async () => {
    const { spawned, output, deps } = harness(fakeStore(), {})
    expect(await runEvals(['--case', CASE], deps)).not.toBe(0)
    expect(output).toEqual([MISSING_KEY_MESSAGE])
    expect(spawned).toEqual([])
  })

  test('--plan-login never calls the store and leaves the inherited env untouched', async () => {
    const store = fakeStore(FICTIONAL_KEY)
    const { spawned, output, deps } = harness(store, { PATH: '/usr/bin' })
    await runEvals(['--case', CASE, '--plan-login'], deps)
    expect(store.calls).toEqual([])
    expect(output[0]).toBe(BILLING_LINES.plan)
    expect(spawned[0]!.env[API_KEY_ENV]).toBeUndefined()
    expect(spawned[0]!.env.PATH).toBe('/usr/bin')
  })

  test('--dry-run never calls the store', async () => {
    const store = fakeStore()
    const { spawned, deps } = harness(store, {})
    expect(await runEvals(['--dry-run'], deps)).toBe(0)
    expect(store.calls).toEqual([])
    expect(spawned).toEqual([])
  })
})

describe('eval key command', () => {
  function keyHarness(store: FakeStore, answer: () => Promise<string>) {
    const output: string[] = []
    const prompts: string[] = []
    const deps = {
      store,
      readSecret: (prompt: string) => { prompts.push(prompt); return answer() },
      log: (line: string) => output.push(line), error: (line: string) => output.push(line),
    }
    return { output, prompts, deps }
  }

  test('saves the prompted key under the eval service and name without printing it', async () => {
    const store = fakeStore()
    const { output, prompts, deps } = keyHarness(store, async () => `${FICTIONAL_KEY}\n`)
    expect(await runKeyCommand([], deps)).toBe(0)
    expect(store.entries.get(`${EVAL_API_KEY_SECRET.service}/${EVAL_API_KEY_SECRET.name}`)).toBe(FICTIONAL_KEY)
    expect(prompts).toEqual([KEY_PROMPT])
    expect(output).toEqual([KEY_SAVED_MESSAGE])
    expect(output.join('\n')).not.toContain(FICTIONAL_KEY)
  })

  test('--delete removes the stored key', async () => {
    const store = fakeStore(FICTIONAL_KEY)
    const { output, prompts, deps } = keyHarness(store, async () => FICTIONAL_KEY)
    expect(await runKeyCommand(['--delete'], deps)).toBe(0)
    expect(store.entries.size).toBe(0)
    expect(prompts).toEqual([])
    expect(output).toEqual([KEY_DELETED_MESSAGE])
  })

  test('refuses an empty key and saves nothing', async () => {
    const store = fakeStore()
    const { output, deps } = keyHarness(store, async () => '   ')
    expect(await runKeyCommand([], deps)).not.toBe(0)
    expect(store.calls).toEqual([])
    expect(output).toEqual([KEY_EMPTY_MESSAGE])
  })

  test('an aborted prompt saves nothing', async () => {
    const store = fakeStore()
    const { output, deps } = keyHarness(store, async () => { throw new PromptAbortedError() })
    expect(await runKeyCommand([], deps)).not.toBe(0)
    expect(store.calls).toEqual([])
    expect(output).toEqual([KEY_ABORTED_MESSAGE])
  })
})
