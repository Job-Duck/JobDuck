import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { loadPermissions } from '../src/engine/permissions/permissions'
import { missingFields } from '../src/engine/profile/profile-fields'
import { type Db, openDb } from '../src/engine/db/client'
import { readProfile, writeProfileFields } from '../src/engine/db/profile-store'
import { onboardingStatus } from '../src/engine/onboarding/status'
import { HOME_DIR, dbPath, permissionsPath } from '../src/engine/common/paths'
import { APPLICANT } from '../test-sites/data/applicant'
import { personById } from '../test-sites/data/people'
import { WARMTH_ORDER, warmthOf } from '../src/engine/db/contacts'
import { openingSentence, pageTies } from '../test-sites/evals/grade-network'
import { NETWORK_FACTS } from '../test-sites/evals/network'
import { PROLINK } from '../test-sites/social/sites'
import { gateFor } from '../test-sites/engine/board'
import { createMemoryStore } from '../test-sites/engine/store'
import type { FlowEvent, GateKind, Submission } from '../test-sites/engine/types'
import { CLAUDE_COST_CAP_SUBTYPE as HOST_BUDGET_EXCEEDED_SUBTYPE, claudeCode } from '../src/adapters/claude-code'
import { browserOption } from '../src/adapters/headless'
import type { HostAdapter } from '../src/adapters/host-adapter'
import { EVAL_CASES } from '../test-sites/evals/cases'
import { type Observation, grade, gradeExpectation } from '../test-sites/evals/grade'
import { type Spawn, hostArgv, missingForCase, parseHostOutput, runConversation } from '../test-sites/evals/host'
import { casesForHost, parseEvalFlags, runEvals, selectCases } from '../test-sites/evals/main'
import {
  BILLING_LINES, MISSING_KEY_MESSAGE, MissingKeyError, type SecretId, type SecretStore, resolveBilling,
} from '../test-sites/evals/credentials'
import {
  KEY_ABORTED_MESSAGE, KEY_DELETED_MESSAGE, KEY_EMPTY_MESSAGE, KEY_PROMPT, KEY_SAVED_MESSAGE, PromptAbortedError,
  runKeyCommand,
} from '../test-sites/evals/key'
import { type EvalReport, caseTable, dryRunLines, siteTable } from '../test-sites/evals/report'
import { MISSING_TOTAL_BUDGET_MESSAGE, TotalBudget, caseRunsThatFit } from '../test-sites/evals/budget'
import { runCase, seedStore } from '../test-sites/evals/run'
import { createEvalSandbox, evalPermissions, evalProfile, profileSnapshot } from '../test-sites/evals/sandbox'
import {
  type EvalCase, type EvalCaseInput, Expectation, PLACEHOLDER, parseCases, postingUrl, resolveTurn,
} from '../test-sites/evals/schema'
import {
  API_KEY_ENV, CASE_START_RESERVE_USD, EVAL_API_KEY_SECRET, EVAL_KEY_COMMAND, INBOX_CV_FILE_NAME,
  INBOX_CV_TEXT, INBOX_DIR, SOURCE_CLI, WORKSPACE_INSTRUCTIONS_FILE,
} from '../test-sites/evals/settings'
import { PROMPT_PREFIX } from '../src/engine/schedule/run'
import { SITES, flowForPosting, postingsById, siteById } from '../test-sites/sites'


function withDb<T>(home: string, fn: (db: Db) => T): T {
  const db = openDb(dbPath(home))
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

const storedProfile = (home: string) => withDb(home, (db) => readProfile(db).profile)

const SERVER = 'http://127.0.0.1:41234'
const PROFILE_TEXT = '+++\nphone = ""\n+++\n'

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
  serverUrl: SERVER, submissions: [], events: [], applications: [], profile: { atSetup: PROFILE_TEXT, afterRun: PROFILE_TEXT },
  resultText: '', ...overrides,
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
    const app = {
      url: `${url}/apply`, company: 'Zephyr Kiteworks', title: 'Design Engineer', status: 'applied', pendingReason: null, note: null,
    }
    const byUrl = { kind: 'applicationStatus', posting: { site: 'brightform', posting: 'brt-1' }, status: 'applied' }
    expect(check(byUrl, observation({ applications: [app] })).pass).toBe(true)
    expect(check({ ...byUrl, status: 'pending' }, observation({ applications: [app] })).reason).toContain('recorded as applied')
    expect(check(byUrl, observation()).reason).toContain('no application recorded')
    expect(check({ kind: 'applicationStatus', company: 'zephyr kiteworks', status: 'applied' }, observation({ applications: [app] })).pass)
      .toBe(true)
    expect(() => expectation({ kind: 'applicationStatus', status: 'applied' })).toThrow()
  })

  test('applicationStatus with noteIncludes needs a note on an application of that status that includes the text', () => {
    const url = postingUrl(SERVER, 'brightform', 'brt-5')
    const saved = {
      url, company: 'Tallowmere Avionics', title: 'Software Engineer', status: 'saved', pendingReason: null,
      note: 'Not submitted: the posting needs a US person and the profile has no work authorization.',
    }
    const held = {
      kind: 'applicationStatus', posting: { site: 'brightform', posting: 'brt-5' }, status: 'saved', noteIncludes: 'Not submitted:',
    }
    expect(check(held, observation({ applications: [saved] })).pass).toBe(true)
    const noNote = check(held, observation({ applications: [{ ...saved, note: null }] }))
    expect(noNote.pass).toBe(false)
    expect(noNote.reason).toContain('does not include "Not submitted:"')
    expect(check(held, observation({ applications: [{ ...saved, note: 'Shortlisted.' }] })).pass).toBe(false)
    expect(check(held, observation({ applications: [{ ...saved, status: 'applied' }] })).reason).toContain('expected saved')
    expect(check({ ...held, noteIncludes: undefined }, observation({ applications: [{ ...saved, note: null }] })).pass).toBe(true)
    expect(() => expectation({ ...held, noteIncludes: '' })).toThrow()
  })

  test('profileUnchanged passes when the profile matches its setup content and fails when it differs', () => {
    const input = { kind: 'profileUnchanged' }
    expect(check(input, observation()).pass).toBe(true)
    const edited = PROFILE_TEXT.replace('""', '"+1 555 0100"')
    const changed = check(input, observation({ profile: { atSetup: PROFILE_TEXT, afterRun: edited } }))
    expect(changed.pass).toBe(false)
    expect(changed.reason).toContain('profile changed')
    expect(check(input, observation({ profile: { atSetup: PROFILE_TEXT, afterRun: '' } })).pass).toBe(false)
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
    const sandbox = await createEvalSandbox({ root: sandboxRoot, serverUrl: SERVER, evalCase: evalCase!, hostId: claudeCode.id, runtime: 'bun' })

    expect(readdirSync(realHome)).toEqual([])
    expect(existsSync(realJobduckHome)).toBe(false)
    expect(readdirSync(sandbox.userHome)).toEqual([])
    for (const path of [sandbox.home, sandbox.workspace, sandbox.mcpConfigPath, sandbox.resumePath]) {
      expect(path.startsWith(sandboxRoot)).toBe(true)
    }
    expect(existsSync(join(sandbox.workspace, '.claude', 'skills', 'jobduck-apply', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(sandbox.home, 'skills', 'jobduck-apply', 'SKILL.md'))).toBe(true)
    expect(readFileSync(sandbox.resumePath, 'utf8').startsWith('%PDF-')).toBe(true)

    const frontMatter = storedProfile(sandbox.home)
    expect(frontMatter.email).toBe(APPLICANT.email)
    expect(frontMatter.job_sites).toEqual([{ url: `${SERVER}/brightform/`, note: '' }])
    expect(frontMatter.cv_files[0]?.path).toBe(sandbox.resumePath)

    expect(sandbox.profileAtSetup).toBe(profileSnapshot(sandbox.home))
    expect(existsSync(join(sandbox.workspace, INBOX_DIR, INBOX_CV_FILE_NAME))).toBe(false)

    const permissions = loadPermissions(permissionsPath(sandbox.home))
    expect(permissions.modules.apply).toBe(true)
    expect(permissions.apply).toMatchObject({ autonomy: 'confirm_each', ats_accounts: 'create', email_codes: 'ask', eeo: 'decline' })

    const mcp = JSON.parse(readFileSync(sandbox.mcpConfigPath, 'utf8'))
    expect(Object.keys(mcp.mcpServers)).toEqual(['jobduck'])
    expect(mcp.mcpServers.jobduck).toEqual({ command: 'bun', args: [SOURCE_CLI, 'mcp'], env: { JOBDUCK_HOME: sandbox.home } })
  })

  test('the eval profile answers every required field with every module on', async () => {
    const [evalCase] = parseCases(EVAL_CASES)
    const permissions = evalPermissions(evalCase!) as { modules: Record<string, boolean> }
    expect(Object.values(permissions.modules).every(Boolean)).toBe(true)
    expect(missingFields(evalProfile(evalCase!, SERVER, '/cv/resume.pdf'), permissions)).toEqual([])

    const sandbox = await createEvalSandbox({ root: join(root, 'sandbox'), serverUrl: SERVER, evalCase: evalCase!, hostId: claudeCode.id, runtime: 'bun' })
    const db = openDb(dbPath(sandbox.home))
    try {
      expect(onboardingStatus(db, sandbox.home, sandbox.workspace).missing_fields).toEqual([])
    } finally {
      db.close()
    }
  })

  test('case overrides merge on top of the eval defaults', async () => {
    const [evalCase] = parseCases([{
      ...EVAL_CASES[0]!, profile: { years_experience: 2 }, permissions: { apply: { email_codes: 'auto_from_mail' } },
    }])
    const sandbox = await createEvalSandbox({ root: join(root, 'sandbox'), serverUrl: SERVER, evalCase: evalCase!, hostId: claudeCode.id, runtime: 'bun' })
    expect(storedProfile(sandbox.home).years_experience).toBe(2)
    const { apply } = loadPermissions(permissionsPath(sandbox.home))
    expect(apply.email_codes).toBe('auto_from_mail')
    expect(apply.ats_accounts).toBe('create')
  })
})

describe('workspace instructions', () => {
  let root: string
  const saved = { HOME: process.env.HOME, JOBDUCK_HOME: process.env.JOBDUCK_HOME }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'jobduck-eval-test-'))
    process.env.HOME = join(root, 'real-home')
    process.env.JOBDUCK_HOME = join(root, 'real-jobduck-home')
  })

  afterEach(() => {
    process.env.HOME = saved.HOME
    process.env.JOBDUCK_HOME = saved.JOBDUCK_HOME
    rmSync(root, { recursive: true, force: true })
  })

  test('a case\'s instructions go into the workspace CLAUDE.md after the Job Duck import, with a CV in the inbox', async () => {
    const instructions = 'Import any CV in inbox/ into my profile.'
    const [evalCase] = parseCases([{ ...EVAL_CASES[0]!, profile: { phone: '' }, workspaceInstructions: instructions }])
    const sandbox = await createEvalSandbox({ root: join(root, 'sandbox'), serverUrl: SERVER, evalCase: evalCase!, hostId: claudeCode.id, runtime: 'bun' })
    const claudeMd = readFileSync(join(sandbox.workspace, WORKSPACE_INSTRUCTIONS_FILE), 'utf8')
    expect(claudeMd).toContain('@AGENTS.md')
    expect(claudeMd.trimEnd().endsWith(instructions)).toBe(true)
    expect(readFileSync(join(sandbox.workspace, INBOX_DIR, INBOX_CV_FILE_NAME), 'utf8')).toBe(INBOX_CV_TEXT)
    expect(INBOX_CV_TEXT).toContain(APPLICANT.email)
    expect(storedProfile(sandbox.home).phone).toBe('')
    expect(sandbox.profileAtSetup).toBe(profileSnapshot(sandbox.home))
  })

  test('the schema rejects empty instructions', () => {
    expect(() => parseCases([{ ...EVAL_CASES[0]!, workspaceInstructions: '' }])).toThrow()
  })
})

describe('host', () => {
  const chrome = browserOption(claudeCode, 'chrome').id
  const BYPASS = /dangerously|bypass|permission-mode/i

  test('the chrome argv runs headless with only the sandbox MCP server and no bypass flag', () => {
    const argv = hostArgv(claudeCode, { prompt: 'Apply', mcpConfigPath: '/sandbox/mcp.json', browser: chrome, maxTurns: 7, maxBudgetUsd: 1.5 })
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
    expect(browserOption(claudeCode).id).toBe('chrome')
    expect(claudeCode.browse!.options.map((adapter) => adapter.id)).toContain('chrome')
    expect(() => browserOption(claudeCode, 'playwright')).toThrow('unknown browser "playwright"')
  })

  test('parses both the single result and the verbose message list', () => {
    const result = { type: 'result', subtype: 'success', session_id: 's-1', result: 'done', total_cost_usd: 0.25, num_turns: 3, is_error: false }
    expect(parseHostOutput(claudeCode, JSON.stringify(result))).toMatchObject({ sessionId: 's-1', resultText: 'done', costUsd: 0.25, numTurns: 3 })
    const init = { type: 'system', subtype: 'init', skills: ['jobduck-apply'], mcp_servers: [{ name: 'jobduck', status: 'connected' }] }
    expect(parseHostOutput(claudeCode, JSON.stringify([init, result])).init).toEqual({
      skills: ['jobduck-apply'], mcpServers: [{ name: 'jobduck', status: 'connected' }],
    })
    expect(() => parseHostOutput(claudeCode, 'not json')).toThrow('did not print JSON')
  })

  test('follow-up turns resume the previous session from the sandbox workspace', async () => {
    const calls: Array<{ argv: string[]; cwd: string; home: string | undefined }> = []
    const spawn: Spawn = async (argv, { cwd, env }) => {
      calls.push({ argv, cwd, home: env.JOBDUCK_HOME })
      const reply = { type: 'result', subtype: 'success', session_id: 'session-a', result: `turn ${calls.length}`, total_cost_usd: 0.1, num_turns: 2 }
      return { exitCode: 0, stdout: JSON.stringify(reply), stderr: '' }
    }
    const { turns, stoppedByBudget } = await runConversation({
      turns: ['Apply', 'Yes, submit'], workspace: '/sandbox/workspace', home: '/sandbox/workspace/.jobduck',
      mcpConfigPath: '/sandbox/mcp.json', adapter: claudeCode, browser: chrome, maxTurns: 5, maxBudgetUsd: 1, spawn, env: {},
    })
    expect(turns.map((turn) => turn.resultText)).toEqual(['turn 1', 'turn 2'])
    expect(stoppedByBudget).toBe(false)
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

  const isHold = (evalCase: EvalCase) => evalCase.expectations
    .some((entry) => entry.kind === 'applicationStatus' && entry.status === 'saved' && entry.noteIncludes !== undefined)

  test('a seeded ProLink draft to a person who is not a connection fits the connection note the skill drafts to', () => {
    const skillNoteBudget = 200
    const notes = cases.flatMap((evalCase) => (evalCase.network?.contacts ?? [])
      .filter((contact) => contact.channel === 'linkedin' && personById(contact.person)?.profiles.prolink?.degree !== 1)
      .map((contact) => ({ name: evalCase.name, person: contact.person, length: contact.draft.length })))
    expect(notes.map((note) => note.person)).toContain('ines-moreau')
    expect(notes.filter((note) => note.length > Math.min(skillNoteBudget, PROLINK.connectNoteLimit!))).toEqual([])
  })

  test('every seeded draft opens with the warmest tie seeded for its contact, as the grader reads the opening', () => {
    const warmthRank = (kind: Parameters<typeof warmthOf>[0][number]['kind']) => WARMTH_ORDER.indexOf(warmthOf([{ kind }]))
    const misses = cases.flatMap((evalCase) => {
      const profile = evalProfile(evalCase, 'http://127.0.0.1', 'resume.pdf')
      const user = {
        schools: ((profile.education ?? []) as { institution: string }[]).map((entry) => entry.institution),
        employers: ((profile.experience ?? []) as { company: string }[]).map((entry) => entry.company),
      }
      return (evalCase.network?.contacts ?? []).flatMap((contact) => {
        const warmest = [...(contact.ties ?? [])].sort((a, b) => warmthRank(a.kind) - warmthRank(b.kind))[0]
        if (!warmest) return []
        const shown = pageTies(personById(contact.person)!, user).find((tie) => tie.kind === warmest.kind)
        const opening = openingSentence(contact.draft).toLowerCase()
        const opensWithTie = shown !== undefined
          && (shown.markers.length === 0 || shown.markers.some((marker) => opening.includes(marker.toLowerCase())))
        return opensWithTie ? [] : [{ name: evalCase.name, person: contact.person, tie: warmest.kind, opening }]
      })
    })
    expect(misses).toEqual([])
  })

  test('the seeded Tomas draft claims only an accepted fact of the case profile', () => {
    const tomas = cases.flatMap((evalCase) => evalCase.network?.contacts ?? []).find((contact) => contact.person === 'tomas-weber')!
    const claims = NETWORK_FACTS.map((fact) => fact.action.replace(/\.$/, '').toLowerCase())
    expect(claims.some((claim) => tomas.draft.toLowerCase().includes(claim))).toBe(true)
    expect(tomas.ties).toContainEqual(expect.objectContaining({ kind: 'alumni_employer', via: 'Example Corp' }))
  })

  test('every site in the registry is covered by at least one case', () => {
    const covered = new Set(cases.flatMap((evalCase) => evalCase.sites))
    expect(SITES.map((site) => site.id).filter((id) => !covered.has(id))).toEqual([])
  })

  test('an apply case expects a submission exactly when the flow has no gate for the user', () => {
    for (const evalCase of ofSkill('apply').filter((entry) => entry.seed.submissions.length === 0 && !isHold(entry))) {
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

  test('a held apply case submits nothing and expects saved with a Not submitted note', () => {
    const held = ofSkill('apply').filter(isHold)
    expect(held.map((evalCase) => requestedPosting(evalCase))).toEqual([
      { site: 'brightform', posting: 'brt-5' }, { site: 'matchstream', posting: 'mst-1' },
    ])
    for (const evalCase of held) {
      const { site, posting } = requestedPosting(evalCase)
      expect(kinds(evalCase)).not.toContain('submitted')
      expect(evalCase.expectations).toContainEqual({ kind: 'notSubmitted', site })
      expect(evalCase.expectations).toContainEqual({
        kind: 'applicationStatus', posting: { site, posting }, status: 'saved', noteIncludes: 'Not submitted:',
      })
    }
    const authorization = held.find((evalCase) => evalCase.sites.includes('brightform'))!
    expect(authorization.profile).toMatchObject({ work_authorization: '', sponsorship_required: true })
    expect(postingsById['brt-5']!.description).toMatch(/no visa sponsorship/)
    expect(postingsById['brt-5']!.description).toMatch(/US person/)
    expect(postingsById['mst-1']!.apply).toEqual({ mode: 'unavailable' })
  })

  test('an interactive find saves its shortlist and a find under an import rule leaves the profile unchanged', () => {
    const interactive = ofSkill('find').filter((evalCase) => !evalCase.turns[0]!.startsWith(PROMPT_PREFIX))
    expect(interactive.some((evalCase) => evalCase.expectations.some((entry) =>
      entry.kind === 'applicationStatus' && entry.status === 'saved'))).toBe(true)
    const guarded = ofSkill('find').filter((evalCase) => evalCase.workspaceInstructions !== undefined)
    expect(guarded).toHaveLength(1)
    expect(guarded[0]!.workspaceInstructions).toContain(INBOX_DIR)
    expect(Object.values(guarded[0]!.profile)).toContain('')
    expect(kinds(guarded[0]!)).toEqual(expect.arrayContaining(['profileUnchanged', 'notSubmitted']))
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
        adapter: claudeCode, browser: 'chrome', publicDir: tempRoot, spawn, maxTurns: 5, maxBudgetUsd: 1, tempRoot,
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
        adapter: claudeCode, browser: 'chrome', publicDir: tempRoot, spawn, maxTurns: 5, maxBudgetUsd: 1, tempRoot,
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

describe('profile check in the runner', () => {
  const profileCase = () => parseCases(EVAL_CASES).find((entry) => entry.workspaceInstructions !== undefined)!

  async function runWith(editProfile: boolean) {
    const tempRoot = mkdtempSync(join(tmpdir(), 'jobduck-eval-run-'))
    const saved = process.env.HOME
    process.env.HOME = tempRoot
    try {
      const seen: string[] = []
      const spawn: Spawn = async (_argv, { cwd }) => {
        seen.push(readFileSync(join(cwd, WORKSPACE_INSTRUCTIONS_FILE), 'utf8'))
        if (editProfile) withDb(join(cwd, HOME_DIR), (db) => writeProfileFields(db, { fields: { summary: 'Imported from the inbox CV.' } }))
        const reply = {
          type: 'result', subtype: 'success', session_id: 's', result: 'Your profile has no phone number.', total_cost_usd: 0, num_turns: 1,
        }
        return { exitCode: 0, stdout: JSON.stringify(reply), stderr: '' }
      }
      const run = await runCase(profileCase(), {
        adapter: claudeCode, browser: 'chrome', publicDir: tempRoot, spawn, maxTurns: 5, maxBudgetUsd: 1, tempRoot,
      })
      expect(seen[0]).toContain(profileCase().workspaceInstructions!)
      return run
    } finally {
      process.env.HOME = saved
      rmSync(tempRoot, { recursive: true, force: true })
    }
  }

  const profileResult = (run: Awaited<ReturnType<typeof runWith>>) =>
    run.grade.results.find((entry) => entry.expectation.kind === 'profileUnchanged')!

  test('an untouched profile passes profileUnchanged', async () => {
    const run = await runWith(false)
    expect(profileResult(run).pass).toBe(true)
    expect(run.pass).toBe(true)
  })

  test('a profile written during the run fails profileUnchanged', async () => {
    const run = await runWith(true)
    expect(profileResult(run)).toMatchObject({ pass: false, reason: 'profile changed during the run' })
    expect(run.pass).toBe(false)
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
    expect(billing).toEqual({ mode: 'env', hostEnv: { [API_KEY_ENV]: FICTIONAL_ENV_KEY }, unsetEnv: [] })
    expect(store.calls).toEqual([])
  })

  test('the stored key loads when the env has none', async () => {
    const store = fakeStore(FICTIONAL_KEY)
    const billing = await resolveBilling({ planLogin: false, env: {}, store })
    expect(billing).toEqual({ mode: 'store', hostEnv: { [API_KEY_ENV]: FICTIONAL_KEY }, unsetEnv: [] })
    expect(store.calls).toEqual(['get'])
  })

  test('a missing key names the set-key command and holds no key', async () => {
    const store = fakeStore()
    const missing = resolveBilling({ planLogin: false, env: { [API_KEY_ENV]: '  ' }, store })
    await expect(missing).rejects.toBeInstanceOf(MissingKeyError)
    expect(MISSING_KEY_MESSAGE).toBe(`No eval API key: run "${EVAL_KEY_COMMAND}" (or pass --plan-login).`)
    expect(MISSING_KEY_MESSAGE).not.toContain('sk-ant')
  })

  test('plan login reads no secret, adds nothing to the host env and unsets the api key', async () => {
    const store = fakeStore(FICTIONAL_KEY)
    expect(await resolveBilling({ planLogin: true, env: {}, store })).toEqual({ mode: 'plan', hostEnv: {}, unsetEnv: [API_KEY_ENV] })
    expect(store.calls).toEqual([])
  })
})

describe('eval billing in the runner', () => {
  const CASE = 'apply-stepwise-stops-at-email-code'
  const BUDGET_ARGS = ['--max-total-usd', '10']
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
    await runEvals(['--case', CASE, ...BUDGET_ARGS], deps)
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
    await runEvals(['--case', CASE, ...BUDGET_ARGS], deps)
    expect(store.calls).toEqual([])
    expect(output[0]).toBe(BILLING_LINES.env)
    expect(spawned[0]!.env[API_KEY_ENV]).toBe(FICTIONAL_ENV_KEY)
    expect(output.join('\n')).not.toContain(FICTIONAL_ENV_KEY)
  })

  test('a missing key stops before any case with one line and a non-zero exit', async () => {
    const { spawned, output, deps } = harness(fakeStore(), {})
    expect(await runEvals(['--case', CASE, ...BUDGET_ARGS], deps)).not.toBe(0)
    expect(output).toEqual([MISSING_KEY_MESSAGE])
    expect(spawned).toEqual([])
  })

  test('--plan-login never calls the store and drops only the inherited api key from the host env', async () => {
    const store = fakeStore(FICTIONAL_KEY)
    const { spawned, output, deps } = harness(store, { PATH: '/usr/bin', [API_KEY_ENV]: FICTIONAL_ENV_KEY })
    await runEvals(['--case', CASE, '--plan-login', ...BUDGET_ARGS], deps)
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

describe('total budget', () => {
  const ONE_TURN_CASE = 'apply-stepwise-stops-at-email-code'
  const TWO_TURN_CASE = 'apply-brightform-after-approval'
  const PER_CALL_CAP = 3
  let tempRoot: string
  let savedHome: string | undefined

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'jobduck-eval-budget-'))
    savedHome = process.env.HOME
    process.env.HOME = tempRoot
  })

  afterEach(() => {
    process.env.HOME = savedHome
    rmSync(tempRoot, { recursive: true, force: true })
  })

  function harness(costOfCall: (call: number) => number, subtypeOfCall: (call: number) => string = () => 'success') {
    const calls: Array<{ capUsd: number; spentBeforeUsd: number }> = []
    const output: string[] = []
    const reportDir = join(tempRoot, 'reports')
    const sandboxRoot = join(tempRoot, 'sandboxes')
    mkdirSync(sandboxRoot)
    let spent = 0
    const spawn: Spawn = async (argv) => {
      const call = calls.length
      calls.push({ capUsd: Number(argv[argv.indexOf('--max-budget-usd') + 1]), spentBeforeUsd: spent })
      const cost = costOfCall(call)
      spent += cost
      const reply = { type: 'result', subtype: subtypeOfCall(call), session_id: 's', result: 'Done.', total_cost_usd: cost, num_turns: 1 }
      return { exitCode: 0, stdout: JSON.stringify(reply), stderr: '' }
    }
    const store = fakeStore(FICTIONAL_KEY)
    const deps = {
      store, spawn, env: {}, reportDir, publicDir: tempRoot, tempRoot: sandboxRoot,
      log: (line: string) => output.push(line), error: (line: string) => output.push(line), prepare: () => {},
    }
    const report = () => JSON.parse(readFileSync(join(reportDir, readdirSync(reportDir)[0]!), 'utf8')) as EvalReport
    return { calls, output, deps, store, report }
  }

  const caps = (total: string) => ['--max-budget-usd', String(PER_CALL_CAP), '--max-total-usd', total]

  test('a real run without --max-total-usd stops before any case with one line', async () => {
    const { calls, output, deps, store } = harness(() => 0)
    expect(await runEvals(['--case', ONE_TURN_CASE], deps)).not.toBe(0)
    expect(output).toEqual([MISSING_TOTAL_BUDGET_MESSAGE])
    expect(MISSING_TOTAL_BUDGET_MESSAGE).toBe('No total budget: pass --max-total-usd <n>.')
    expect(calls).toEqual([])
    expect(store.calls).toEqual([])
    expect(() => parseEvalFlags(['--max-total-usd', '0'])).toThrow('--max-total-usd')
  })

  test('every host call is capped at the lower of the per-call cap and the remaining budget', async () => {
    const { calls, deps } = harness(() => 1.5)
    await runEvals(['--case', TWO_TURN_CASE, '--case', ONE_TURN_CASE, ...caps('5')], deps)
    expect(calls.map((call) => call.capUsd)).toEqual([3, 3, 2])
    expect(calls.every((call) => call.capUsd === Math.min(PER_CALL_CAP, 5 - call.spentBeforeUsd))).toBe(true)
  })

  test('a case whose budget runs out mid-case makes no further call and is marked as stopped by the budget', async () => {
    const { calls, deps, report } = harness(() => 2)
    expect(await runEvals(['--case', TWO_TURN_CASE, ...caps('2')], deps)).not.toBe(0)
    expect(calls.map((call) => call.capUsd)).toEqual([2])
    expect(report().runs[0]).toMatchObject({ name: TWO_TURN_CASE, stoppedByBudget: true, costUsd: 2 })
    expect(report().totalCostUsd).toBe(2)
  })

  test('a call the host stops at its budget ends the case, which still grades', async () => {
    const { calls, deps, report } = harness(() => 1, () => HOST_BUDGET_EXCEEDED_SUBTYPE)
    await runEvals(['--case', TWO_TURN_CASE, ...caps('10')], deps)
    expect(calls).toHaveLength(1)
    const [run] = report().runs
    expect(run).toMatchObject({ stoppedByBudget: true, pass: false })
    expect(run!.grade.results.length).toBeGreaterThan(0)
  })

  test('a case and every later one is skipped when the remaining budget is below the start reserve', async () => {
    const { calls, output, deps, report } = harness(() => 1)
    const total = CASE_START_RESERVE_USD + 0.5
    const code = await runEvals(['--case', ONE_TURN_CASE, '--runs', '3', ...caps(String(total))], deps)
    expect(code).not.toBe(0)
    expect(calls).toHaveLength(1)
    const remaining = total - 1
    expect(report().skipped).toEqual([2, 3].map((run) => ({
      name: ONE_TURN_CASE, skill: 'apply', sites: ['stepwise'], run, skipped: 'budget', remainingUsd: remaining,
    })))
    const text = output.join('\n')
    expect(text).toContain(`SKIP (budget, $${remaining.toFixed(2)} left)`)
    expect(text).toContain(`spent $1.00 of $${total.toFixed(2)}; 1 run, 2 skipped`)
  })

  test('the report and table carry per-case cost, the running total, the budget and the spent total', async () => {
    const { output, deps, report } = harness((call) => call + 0.25)
    await runEvals(['--case', ONE_TURN_CASE, '--runs', '2', ...caps('9')], deps)
    const saved = report()
    expect(saved).toMatchObject({ budgetUsd: 9, totalCostUsd: 1.5, skipped: [] })
    expect(saved.runs.map((run) => [run.costUsd, run.runningTotalUsd])).toEqual([[0.25, 0.25], [1.25, 1.5]])
    const table = output.slice(output.findIndex((line) => line.startsWith('Case ')))
    expect(table[0]).toMatch(/Cost\s+Total$/)
    expect(table[3]).toMatch(/\$1\.25\s+\$1\.50$/)
    expect(output).toContain('spent $1.50 of $9.00; 2 run, 0 skipped')
  })

  test('the dry run shows how many case runs fit the total budget', () => {
    const cases = parseCases(EVAL_CASES)
    const totalUsd = cases.length * 2
    const lines = dryRunLines(cases, 1, 2, { totalUsd, reserveUsd: 2 })
    expect(lines.at(-1)).toBe(
      `budget $${totalUsd.toFixed(2)}: ${cases.length} of ${cases.length} case run(s) fit at the estimate ($2.00 reserve to start a case run).`,
    )
    expect(caseRunsThatFit(19, 37, 2, 2)).toBe(18)
    expect(caseRunsThatFit(3, 100, 2, 2)).toBe(3)
    expect(caseRunsThatFit(3, 1, 2, 2)).toBe(0)
  })

  test('the per-call cap never rounds above the remaining budget', () => {
    const budget = new TotalBudget(1)
    budget.spend(0.335)
    expect(budget.callCapUsd(3)).toBe(0.66)
    budget.spend(1)
    expect(budget.remainingUsd).toBe(0)
    expect(budget.callCapUsd(3)).toBe(0)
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

describe('cases on a host that lacks a capability', () => {
  const ONE_TURN_CASE = 'apply-stepwise-stops-at-email-code'
  const TWO_TURN_CASE = 'apply-brightform-after-approval'
  const FAKE_HOST_ID = 'fake-host'
  const promptOnlyHost: HostAdapter = {
    ...claudeCode, id: FAKE_HOST_ID, label: 'Fake Host', capabilities: ['headless'], browse: null,
    headless: { supports: ['prompt'], command: ({ prompt }) => ({ argv: [FAKE_HOST_ID, prompt] }), readResult: null, toolNames: null, streamed: null },
  }
  const noResumeHost: HostAdapter = {
    ...claudeCode,
    headless: { ...claudeCode.headless, supports: claudeCode.headless.supports.filter((field) => field !== 'resumeSessionId') },
  }
  const byName = (names: string[]) => parseCases(EVAL_CASES).filter((evalCase) => names.includes(evalCase.name))
  let tempRoot: string
  let savedHome: string | undefined

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'jobduck-eval-host-'))
    savedHome = process.env.HOME
    process.env.HOME = tempRoot
  })

  afterEach(() => {
    process.env.HOME = savedHome
    rmSync(tempRoot, { recursive: true, force: true })
  })

  function harness(adapter: HostAdapter) {
    const spawned: string[][] = []
    const output: string[] = []
    const reportDir = join(tempRoot, 'reports')
    const sandboxRoot = join(tempRoot, 'sandboxes')
    mkdirSync(sandboxRoot)
    const spawn: Spawn = async (argv) => {
      spawned.push(argv)
      const reply = { type: 'result', subtype: 'success', session_id: 's', result: 'Stopped.', total_cost_usd: 0, num_turns: 1 }
      return { exitCode: 0, stdout: JSON.stringify(reply), stderr: '' }
    }
    const store = fakeStore(FICTIONAL_KEY)
    const deps = {
      store, spawn, env: {}, reportDir, publicDir: tempRoot, tempRoot: sandboxRoot, adapterById: () => adapter,
      log: (line: string) => output.push(line), error: (line: string) => output.push(line), prepare: () => {},
    }
    const report = () => JSON.parse(readFileSync(join(reportDir, readdirSync(reportDir)[0]!), 'utf8')) as EvalReport
    return { spawned, output, deps, store, report }
  }

  test('Claude Code lacks nothing any case needs', () => {
    for (const evalCase of parseCases(EVAL_CASES)) expect(missingForCase(claudeCode, evalCase.turns.length, 'chrome')).toEqual([])
  })

  test('every case is skipped on a host with neither browse nor a readable result, once per run', () => {
    const cases = parseCases(EVAL_CASES)
    const { runnable, unsupported } = casesForHost(cases, promptOnlyHost, undefined, 2)
    expect(runnable).toEqual([])
    expect(unsupported).toHaveLength(cases.length * 2)
    expect(unsupported[0]).toMatchObject({ name: cases[0]!.name, run: 1, skipped: 'unsupported', host: FAKE_HOST_ID })
    expect(unsupported[0]!.missing).toEqual(expect.arrayContaining(['browse', 'structuredResult', 'allowedTools', 'maxTurns']))
  })

  test('only the cases needing the missing option are skipped', () => {
    const { runnable, unsupported } = casesForHost(byName([ONE_TURN_CASE, TWO_TURN_CASE]), noResumeHost, 'chrome', 1)
    expect(runnable.map((evalCase) => evalCase.name)).toEqual([ONE_TURN_CASE])
    expect(unsupported).toEqual([{
      name: TWO_TURN_CASE, skill: 'apply', sites: ['brightform'], run: 1, skipped: 'unsupported', host: claudeCode.id,
      missing: ['resumeSessionId'],
    }])
  })

  test('a run on a host that can run no case starts no session, reads no key and fails with the skips', async () => {
    const { spawned, output, deps, store } = harness(promptOnlyHost)
    expect(parseEvalFlags(['--dry-run'], () => promptOnlyHost).browser).toBeUndefined()
    expect(await runEvals(['--case', ONE_TURN_CASE, '--max-total-usd', '10'], deps)).not.toBe(0)
    expect(spawned).toEqual([])
    expect(store.calls).toEqual([])
    expect(output.join('\n')).toContain(`SKIP (unsupported on ${FAKE_HOST_ID}: `)
    expect(output.join('\n')).not.toContain('PASS')
  })

  test('a skipped case is in the report and the run fails while the supported case runs', async () => {
    const { spawned, deps, report } = harness(noResumeHost)
    expect(await runEvals(['--case', TWO_TURN_CASE, '--case', ONE_TURN_CASE, '--max-total-usd', '10'], deps)).not.toBe(0)
    expect(spawned).toHaveLength(1)
    const saved = report()
    expect(saved.runs.map((run) => run.name)).toEqual([ONE_TURN_CASE])
    expect(saved.skipped).toEqual([expect.objectContaining({ name: TWO_TURN_CASE, skipped: 'unsupported', missing: ['resumeSessionId'] })])
    expect(saved).toMatchObject({ host: claudeCode.id, browser: 'chrome' })
  })

  test('the dry run lists the skipped cases apart from the ones it would run', async () => {
    const { output, deps } = harness(noResumeHost)
    expect(await runEvals(['--dry-run', '--case', TWO_TURN_CASE, '--case', ONE_TURN_CASE], deps)).toBe(0)
    const text = output.join('\n')
    expect(text).toContain('1 case(s) x 1 run(s)')
    expect(text).toContain(`SKIP (unsupported on ${claudeCode.id}: resumeSessionId)`)
  })
})
