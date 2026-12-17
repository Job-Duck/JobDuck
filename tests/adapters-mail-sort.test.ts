import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import {
  CLAUDE_FLAGS, CLAUDE_GMAIL_CONNECTOR, CLAUDE_MAIL_CONNECTORS, CLAUDE_MAIL_DENIED_BUILTINS, CLAUDE_MODELS, CLAUDE_OAUTH_TOKEN_VAR, CLAUDE_SUBAGENT_TOOLS,
  claudeCode, claudeMailAccess, claudeMailJobDuckTools, claudeToolServerKey,
} from '../src/adapters/claude-code'
import { codex } from '../src/adapters/codex'
import { BINARY_NAME_ENV, binaryIdentity } from '../src/engine/common/binary'
import { SORT_MAIL_JOBDUCK_TOOLS } from '../src/engine/mail/sort-mail'
import { TOOL_NAMES } from '../src/mcp/tools'
import { gemini } from '../src/adapters/gemini'
import type { MailSortRun } from '../src/adapters/host-adapter'
import { HOST_DIRECTORY, HOST_IDS } from '../src/adapters/registry'
import { type HostRunTrace, hostDirectory } from '../src/engine/common/host-directory'
import { preserveEnv, sandbox } from './helpers'
import './provide-host-directory'

const GMAIL_TOOLS = [
  'apply_sensitive_message_label', 'apply_sensitive_thread_label', 'create_draft', 'create_label', 'delete_draft', 'delete_label',
  'download_gmail_attachment', 'forward', 'get_draft', 'get_message', 'get_thread', 'label_message', 'label_thread', 'list_drafts',
  'list_labels', 'mark_message_spam', 'mark_thread_spam', 'reply', 'search_threads', 'send_message', 'trash_message', 'trash_thread',
  'unlabel_message', 'unlabel_thread', 'unmark_message_spam', 'unmark_thread_spam', 'untrash_message', 'untrash_thread', 'update_draft',
  'update_label', 'update_message_labels',
]
const ALLOWED_SUFFIXES = ['search_threads', 'get_thread', 'list_labels', 'create_label', 'label_thread', 'unlabel_thread']
const FORBIDDEN_WORDS = ['send', 'reply', 'forward', 'draft', 'trash', 'spam', 'delete']

const claudeMail = claudeCode.mailSort!
const gmail = (tool: string) => `mcp__claude_ai_Gmail__${tool}`

function initLine(status: string, tools: string[] = GMAIL_TOOLS.map(gmail)): string {
  return JSON.stringify({
    type: 'system',
    subtype: 'init',
    session_id: 's1',
    mcp_servers: [{ name: 'claude.ai Gmail', status }, { name: 'crm', status: 'connected' }],
    tools: ['Read', 'Agent', 'mcp__crm__send_email', 'mcp__crm__lookup_email', ...tools],
  })
}

const readInit = (line: string) => claudeMail.precheck!.readInit(line)!

test('a Gmail connector that needs sign-in is not ok and names the server and its status', () => {
  expect(claudeMail.mailAccess(readInit(initLine('needs-auth')))).toEqual({ ok: false, detail: 'claude.ai Gmail: needs-auth' })
})

test('a connected Gmail connector allows exactly its six sorting tools from init, never a tool matched on the word email', () => {
  const access = claudeMail.mailAccess(readInit(initLine('connected')))
  expect(access).toMatchObject({ ok: true, server: 'claude.ai Gmail', allowedTools: ALLOWED_SUFFIXES.map(gmail) })
  if (access.ok) expect(access.allowedTools.some((tool) => tool.includes('email'))).toBe(false)
})

test('the tool prefix is derived from the connector server name, not hard-coded', () => {
  expect(claudeToolServerKey('claude.ai Gmail')).toBe('claude_ai_Gmail')
  const connector = { server: 'acme.example Mail+', tools: ['get_thread'] }
  const init = { servers: [{ name: 'acme.example Mail+', status: 'connected' }], tools: ['mcp__acme_example_Mail___get_thread'] }
  expect(claudeMailAccess(init, [connector])).toEqual({
    ok: true, server: 'acme.example Mail+', allowedTools: ['mcp__acme_example_Mail___get_thread'], deniedTools: [...CLAUDE_MAIL_DENIED_BUILTINS],
  })
})

test('mail access names a missing tool, matches case-sensitively, and says when no mail connector is listed', () => {
  const missing = claudeMail.mailAccess(readInit(initLine('connected', GMAIL_TOOLS.filter((tool) => tool !== 'unlabel_thread').map(gmail))))
  expect(missing).toEqual({ ok: false, detail: `claude.ai Gmail: missing ${gmail('unlabel_thread')}` })
  const upper = claudeMail.mailAccess(readInit(initLine('connected', GMAIL_TOOLS.map((tool) => gmail(tool.toUpperCase())))))
  expect(upper.ok).toBe(false)
  expect(claudeMail.mailAccess({ servers: [{ name: 'crm', status: 'connected' }], tools: ['mcp__crm__send_email'] }))
    .toEqual({ ok: false, detail: 'no mail connector' })
})

test('mail access denies every other tool of the connected server plus the risky built-ins, and nothing from other servers', () => {
  const init = {
    servers: [{ name: 'claude.ai Gmail', status: 'connected' }, { name: 'other', status: 'connected' }],
    tools: ['Read', 'Agent', ...ALLOWED_SUFFIXES.map(gmail), gmail('send_message'), gmail('trash_thread'), 'mcp__other__x'],
  }
  const access = claudeMailAccess(init)
  expect(access.ok).toBe(true)
  if (!access.ok) return
  expect(access.deniedTools).toEqual([gmail('send_message'), gmail('trash_thread'), 'Bash', 'Write', 'Edit', 'WebFetch'])
  expect(CLAUDE_MAIL_DENIED_BUILTINS).toEqual(['Bash', 'Write', 'Edit', 'WebFetch'])
  const { argv } = claudeMail.command({ prompt: 'sort', systemNote: 'note', allowedTools: access.allowedTools, deniedTools: access.deniedTools })
  expect(argv[argv.indexOf(CLAUDE_FLAGS.disallowedTools) + 1]).toBe(access.deniedTools.join(','))
  expect(argv[argv.indexOf(CLAUDE_FLAGS.tools) + 1]).toBe('Agent,ToolSearch')
  expect(argv[argv.indexOf(CLAUDE_FLAGS.disallowedTools) + 1]?.split(',')).not.toContain('ToolSearch')
  const allowed = argv[argv.indexOf(CLAUDE_FLAGS.allowedTools) + 1]?.split(',')
  expect(allowed).toEqual(expect.arrayContaining([...ALLOWED_SUFFIXES.map(gmail), 'Agent', 'ToolSearch']))
  expect(allowed?.filter((tool) => tool.startsWith('mcp__'))).toEqual([...ALLOWED_SUFFIXES.map(gmail), ...claudeMailJobDuckTools()])
  expect(argv.filter((arg) => arg === CLAUDE_FLAGS.tools)).toHaveLength(1)
})

test('the Claude sort-mail argv allows check_account, Job Duck\'s three mail tools, find_application, get_application and record_interview on the Job Duck tool server', () => {
  expect(SORT_MAIL_JOBDUCK_TOOLS).toEqual([
    'check_account', 'check_mail_threads', 'record_mail_threads', 'check_mail_evidence', 'find_application', 'get_application',
    'record_interview',
  ])
  for (const tool of SORT_MAIL_JOBDUCK_TOOLS) expect(TOOL_NAMES as readonly string[]).toContain(tool)
})

function allowedServerTools(binaryName: string): string[] {
  const restoreEnv = preserveEnv(BINARY_NAME_ENV)
  process.env[BINARY_NAME_ENV] = binaryName
  try {
    const { argv } = claudeMail.command({ prompt: 'sort', systemNote: 'note', allowedTools: [], deniedTools: null })
    return argv[argv.indexOf(CLAUDE_FLAGS.allowedTools) + 1]!.split(',').filter((tool) => tool.startsWith('mcp__'))
  } finally {
    restoreEnv()
  }
}

for (const [binaryName, server] of [
  ['jobduck', 'jobduck'], ['jobduck-local', 'jobduck-local'], ['jobduck-dev', 'jobduck-dev'], ['jobduck-rc', 'jobduck-rc'],
  ['jobduck-feat.x', 'jobduck-feat_x'],
] as const) {
  test(`the sort-mail command of the ${binaryName} binary allows Job Duck's tools on the ${server} server only`, () => {
    expect(allowedServerTools(binaryName)).toEqual(SORT_MAIL_JOBDUCK_TOOLS.map((tool) => `mcp__${server}__${tool}`))
  })

  test(`the server ${binaryName} registers in .mcp.json is the server its sort-mail command allows`, () => {
    const box = sandbox()
    try {
      const ctx = {
        workspace: box.workspace, home: box.home, userHome: box.userHome, pathEnv: '', dryRun: false,
        binary: binaryIdentity(process.execPath, { [BINARY_NAME_ENV]: binaryName }),
      }
      claudeCode.install.register(ctx)
      const { mcpServers } = JSON.parse(readFileSync(claudeCode.install.configPath(ctx), 'utf8')) as { mcpServers: Record<string, unknown> }
      const registered = Object.keys(mcpServers)
      expect(registered).toEqual([binaryName])
      expect(allowedServerTools(binaryName))
        .toEqual(SORT_MAIL_JOBDUCK_TOOLS.map((tool) => `mcp__${claudeToolServerKey(registered[0]!)}__${tool}`))
    } finally {
      box.cleanup()
    }
  })
}

test('the precheck reads only the init line', () => {
  expect(claudeMail.precheck!.readInit(JSON.stringify({ type: 'result', result: 'x' }))).toBeNull()
  expect(claudeMail.precheck!.readInit('not json')).toBeNull()
})

test('no allowlist holds a send, reply, forward, draft, trash, spam or delete tool', () => {
  const allowlists = [...CLAUDE_MAIL_CONNECTORS.flatMap((connector) => connector.tools), ...CLAUDE_SUBAGENT_TOOLS]
  for (const tool of allowlists) for (const word of FORBIDDEN_WORDS) expect(tool.toLowerCase()).not.toContain(word)
  expect(CLAUDE_GMAIL_CONNECTOR.tools).toEqual(ALLOWED_SUFFIXES)
})

const PLANS: Array<[string, MailSortRun]> = [['claude', claudeMail], ['codex', codex.mailSort!], ['gemini', gemini.mailSort!]]
const BANNED_FLAGS = [CLAUDE_FLAGS.strictToolServers, CLAUDE_FLAGS.settingSources, '--dangerously-skip-permissions', 'bypassPermissions',
  '--yolo', '--dangerously-bypass-approvals-and-sandbox', '--full-auto']

test('no sort-mail argv carries --strict-mcp-config, --setting-sources or a bypass flag', () => {
  for (const [, plan] of PLANS) {
    const argvs = [plan.command({ prompt: 'sort', systemNote: 'note', allowedTools: [gmail('get_thread')], deniedTools: [gmail('send_message')] }).argv]
    if (plan.precheck) argvs.push(plan.precheck.argv())
    for (const argv of argvs) for (const flag of BANNED_FLAGS) expect(argv).not.toContain(flag)
  }
})

test('the Claude sort-mail command streams on the small model with the allowed tools plus subagents, never asking', () => {
  const { argv, stdin } = claudeMail.command({ prompt: 'sort my mail', systemNote: 'be careful', allowedTools: [gmail('get_thread')], deniedTools: [gmail('send_message')] })
  expect(argv.slice(0, 2)).toEqual(['claude', '-p'])
  expect(argv).toContain('stream-json')
  expect(argv).toContain(CLAUDE_FLAGS.verbose)
  expect(argv[argv.indexOf(CLAUDE_FLAGS.permissionMode) + 1]).toBe('dontAsk')
  expect(argv[argv.indexOf(CLAUDE_FLAGS.model) + 1]).toBe(CLAUDE_MODELS.small)
  expect(argv[argv.indexOf(CLAUDE_FLAGS.allowedTools) + 1]).toBe([gmail('get_thread'), ...claudeMailJobDuckTools(), ...CLAUDE_SUBAGENT_TOOLS, 'ToolSearch'].join(','))
  expect(argv[argv.indexOf(CLAUDE_FLAGS.appendSystemPrompt) + 1]).toBe('be careful')
  expect(argv).not.toContain('sort my mail')
  expect(stdin).toBe('sort my mail')
  const precheck = claudeMail.precheck!.argv()
  expect(precheck).toContain('stream-json')
  expect(precheck).not.toContain(CLAUDE_FLAGS.allowedTools)
  expect(precheck[precheck.indexOf(CLAUDE_FLAGS.permissionMode) + 1]).toBe('dontAsk')
})

test('Codex and Gemini put the system note and prompt in their one prompt argument', () => {
  expect(codex.mailSort!.command({ prompt: 'sort', systemNote: 'note', allowedTools: null, deniedTools: null })).toEqual({ argv: ['codex', 'exec', 'note\n\nsort'] })
  expect(gemini.mailSort!.command({ prompt: 'sort', systemNote: 'note', allowedTools: null, deniedTools: null })).toEqual({ argv: ['gemini', '-p', 'note\n\nsort'] })
  expect(codex.mailSort!.precheck).toBeNull()
  expect(gemini.mailSort!.precheck).toBeNull()
})

test('the Claude sort-mail child env never carries the setup token or the parent session vars', () => {
  const parent = { PATH: '/bin', [CLAUDE_OAUTH_TOKEN_VAR]: 'tok', CLAUDECODE: '1', HOME: '/h' }
  const env = claudeMail.childEnv(parent)
  expect(env[CLAUDE_OAUTH_TOKEN_VAR]).toBeUndefined()
  expect(env.CLAUDECODE).toBeUndefined()
  expect(env.PATH).toBe('/bin')
  expect(parent[CLAUDE_OAUTH_TOKEN_VAR]).toBe('tok')
  expect(codex.mailSort!.childEnv(parent)).toEqual(parent)
  expect(gemini.mailSort!.childEnv(parent)).not.toBe(parent)
})

test('Claude output is the result message text and its denied tools; other hosts return stdout whole', () => {
  const stdout = [
    initLine('connected'),
    JSON.stringify({ type: 'assistant', message: { content: [] } }),
    JSON.stringify({ type: 'result', result: 'sorted 3', permission_denials: [{ tool_name: gmail('trash_thread') }] }),
  ].join('\n')
  expect(claudeMail.readOutput(stdout)).toEqual({ text: 'sorted 3', denials: [gmail('trash_thread')], deniedJobDuckTools: [] })
  expect(claudeMail.readOutput('garbage')).toEqual({ text: '', denials: [], deniedJobDuckTools: [] })
  expect(codex.mailSort!.readOutput('done')).toEqual({ text: 'done', denials: [], deniedJobDuckTools: [] })
})

test('Claude output names the denied Job Duck tools without their server, each once, and no other server\'s tool', () => {
  const denied = [
    'mcp__jobduck__check_account', 'mcp__jobduck-local__check_account', 'mcp__jobduck-feat__x__record_mail_threads',
    'mcp__crm__find_application', 'mcp__jobducky__find_application', 'mcp__jobduck__unknown_tool', 'check_mail_threads', 'Bash',
  ]
  const stdout = JSON.stringify({ type: 'result', result: '', permission_denials: denied.map((tool_name) => ({ tool_name })) })
  expect(claudeMail.readOutput(stdout)).toEqual({ text: '', denials: denied, deniedJobDuckTools: ['check_account', 'record_mail_threads'] })
})

describe('signInProblem', () => {
  const NOT_LOGGED_IN = 'Not logged in · Please run /login'
  const EXPIRY_LINE = 'Your sign-in expires on 2026-12-24. Run claude auth login or claude setup-token to renew.'
  const trace = (fields: Partial<HostRunTrace>): HostRunTrace => ({ stdout: '', stderr: '', exitCode: 0, ...fields })
  const result = (text: string, isError: boolean) => JSON.stringify({ type: 'result', is_error: isError, result: text })
  const assistantSays = (text: string) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
  const toolReturns = (text: string) =>
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text }] }] } })

  test('a signed-out phrase on stderr is signed_out', () => {
    expect(claudeMail.signInProblem(trace({ stderr: NOT_LOGGED_IN, exitCode: 1 }))).toBe('signed_out')
    expect(claudeMail.signInProblem(trace({ stderr: 'Invalid API key · Please run /login', exitCode: 1 }))).toBe('signed_out')
    expect(claudeMail.signInProblem(trace({ stderr: 'API Error: 401 {"error":{"message":"OAuth token has expired."}}', exitCode: 1 })))
      .toBe('signed_out')
  })

  test('a signed-out phrase as the text of the final is_error result event is signed_out', () => {
    const stdout = [initLine('connected'), result(NOT_LOGGED_IN, true)].join('\n')
    expect(claudeMail.signInProblem(trace({ stdout, exitCode: 1 }))).toBe('signed_out')
  })

  test('a plain-text stdout with a signed-out phrase is signed_out only when the run exits non-zero', () => {
    expect(claudeMail.signInProblem(trace({ stdout: NOT_LOGGED_IN, exitCode: 1 }))).toBe('signed_out')
    expect(claudeMail.signInProblem(trace({ stdout: `Invalid API key · Please run /login\n`, exitCode: 1 }))).toBe('signed_out')
    expect(claudeMail.signInProblem(trace({ stdout: NOT_LOGGED_IN, exitCode: 0 }))).toBeNull()
  })

  test('stream-json assistant or tool text quoting the phrase is not signed_out even with a non-zero exit', () => {
    expect(claudeMail.signInProblem(trace({ stdout: [initLine('connected'), assistantSays(NOT_LOGGED_IN)].join('\n'), exitCode: 1 })))
      .toBeNull()
    expect(claudeMail.signInProblem(trace({ stdout: [toolReturns(NOT_LOGGED_IN), 'trailing plain text'].join('\n'), exitCode: 1 })))
      .toBeNull()
  })

  test('a signed-out phrase in assistant or tool messages with a successful result is not a sign-in problem', () => {
    const stdout = [
      initLine('connected'),
      assistantSays('The email says: not logged in, please run /login'),
      toolReturns('Subject: Not logged in · Please run /login to see your application'),
      result('sorted 3', false),
    ].join('\n')
    expect(claudeMail.signInProblem(trace({ stdout }))).toBeNull()
  })

  test('a signed-out phrase in a result event without is_error is not a sign-in problem', () => {
    expect(claudeMail.signInProblem(trace({ stdout: result(NOT_LOGGED_IN, false) }))).toBeNull()
    expect(claudeMail.signInProblem(trace({ stdout: JSON.stringify({ type: 'result', result: NOT_LOGGED_IN }) }))).toBeNull()
  })

  test('only the final result event counts', () => {
    const stdout = [result(NOT_LOGGED_IN, true), result('sorted 3', false)].join('\n')
    expect(claudeMail.signInProblem(trace({ stdout, exitCode: 1 }))).toBeNull()
  })

  test('a non-zero exit with nothing signed out on stderr and no error result is not signed_out', () => {
    expect(claudeMail.signInProblem(trace({ stderr: 'Segmentation fault', exitCode: 1 }))).toBeNull()
    expect(claudeMail.signInProblem(trace({ stdout: result('Request timed out', true), exitCode: 1 }))).toBeNull()
    expect(claudeMail.signInProblem(trace({ stdout: toolReturns(NOT_LOGGED_IN), exitCode: 1 }))).toBeNull()
  })

  test('an expiry line on stderr is expiring, and the same line inside a tool message is not', () => {
    expect(claudeMail.signInProblem(trace({ stderr: `${EXPIRY_LINE}\nsorted 3`, stdout: result('sorted 3', false) }))).toBe('expiring')
    expect(claudeMail.signInProblem(trace({ stdout: [toolReturns(EXPIRY_LINE), result('sorted 3', false)].join('\n') }))).toBeNull()
    expect(claudeMail.signInProblem(trace({ stderr: 'sorted 3 threads; one ends on Friday' }))).toBeNull()
  })

  test('the Claude fix names claude auth login, and other hosts read no sign-in problem', () => {
    expect(claudeMail.signInFix).toContain('claude auth login')
    expect(claudeMail.signInFix).not.toContain('setup-token')
    expect(codex.mailSort!.signInProblem(trace({ stderr: NOT_LOGGED_IN, exitCode: 1 }))).toBeNull()
  })
})

test('hostDirectory().mailSort returns a plan for every host with its connect guide, and null for an unknown host', () => {
  const urls: Record<string, string> = {
    claude: 'https://code.claude.com/docs/en/mcp.md#use-mcp-servers-from-claude-ai',
    codex: 'https://learn.chatgpt.com/docs/extend/mcp?surface=cli',
    gemini: 'https://geminicli.com/docs/tools/mcp-server/',
  }
  expect([...HOST_IDS].sort() as string[]).toEqual(Object.keys(urls).sort())
  for (const id of HOST_IDS) expect(hostDirectory().mailSort(id)?.connectGuide.url).toBe(urls[id]!)
  expect(HOST_DIRECTORY.mailSort('nope')).toBeNull()
  expect(hostDirectory().mailSort('claude')?.connectGuide.steps).toContain('/mcp')
  expect(hostDirectory().mailSort('codex')?.connectGuide.steps).toContain('approval_policy = "never"')
  expect(hostDirectory().mailSort('gemini')?.connectGuide.steps).toContain('mcpServers')
})
