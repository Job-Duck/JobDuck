import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CLAUDE_PROJECTS_DIR, claudeProjectFolder } from '../../src/adapters/claude-code/sessions'
import { dbPath } from '../../src/engine/common/paths'
import { openDb } from '../../src/engine/db/client'
import { DRAFT_TARGET, type DraftSetSource, FILL_GAPS, openDraftSet, runSourceFromEnv, saveDrafts } from '../../src/engine/db/fact-drafts'
import { proposeSkills } from '../../src/engine/db/profile-skills'
import { getCvDetail, saveCvEdit } from '../../src/engine/db/cvs'

const FAKE_SESSION_ID = '00000000-0000-4000-8000-000000000001'
const FILL_GAPS_DRAFTS = 3

interface FakeRole { company: string; title: string; experience_index?: number }

/** Reads the role and target the dashboard's role template puts in the prompt, as a real agent would. */
function roleRun(prompt: string): { role: FakeRole; target: string; count: number } | null {
  const role = /^Role: (\{.*\})$/m.exec(prompt)?.[1]
  const target = /^Target: ([^:\s]+(?::\d+)?)/m.exec(prompt)?.[1]
  if (!role || !target || !DRAFT_TARGET.test(target)) return null
  const count = target === FILL_GAPS ? FILL_GAPS_DRAFTS : Number(target.split(':')[1])
  return { role: JSON.parse(role) as FakeRole, target, count }
}

/** The source the real tool server would record: read from the env of the server entry the caller passed in --mcp-config. */
function toolServerSource(args: string[]): DraftSetSource {
  const config = args.indexOf('--mcp-config')
  if (config === -1) return 'agent'
  const servers = (JSON.parse(args[config + 1]!) as { mcpServers: Record<string, { env?: Record<string, string> }> }).mcpServers
  return runSourceFromEnv(Object.values(servers)[0]?.env ?? {})
}

function saveRealDrafts(home: string, { role, target, count }: { role: FakeRole; target: string; count: number }, source: DraftSetSource) {
  const db = openDb(dbPath(home))
  try {
    const set = openDraftSet(db, { role, target, source })
    const drafts = Array.from({ length: count }, (_, index) => ({
      project: index < 2 ? 'Data Pipeline' : 'Reporting',
      category: 'action' as const,
      action: `Built part ${index + 1} of the ${role.title} work at ${role.company}`,
      outcome: index % 2 === 0 ? `Cut manual steps by ${index + 1} hours a week` : null,
      metrics: null,
      skills: ['data_engineering'],
      tools: ['sql'],
      basis: 'stated' as const,
    }))
    return saveDrafts(db, set.id, drafts)
  } finally {
    db.close()
  }
}

function proposeRealSkills(home: string) {
  const db = openDb(dbPath(home))
  try {
    return proposeSkills(db, {
      target_title: 'Data Engineer',
      skills: [{ name: 'Apache Spark', category: 'Data', market_share: 0.6 }, { name: 'dbt', category: 'Data', market_share: 0.4 }],
    })
  } finally {
    db.close()
  }
}

/** Reads the CV and posting ids the dashboard's polish or tailor prompt names, as a real agent would. */
function cvRun(prompt: string): { cvId: number; postingId?: number } | null {
  const cvId = /^CV id: (\d+)$/m.exec(prompt)?.[1]
  const postingId = /^Posting id: (\d+)$/m.exec(prompt)?.[1]
  if (!cvId) return null
  return { cvId: Number(cvId), ...(postingId ? { postingId: Number(postingId) } : {}) }
}

/** Saves what edit_cv would: the CV with its first bullet reworded (marked edited) and the role's bullets reversed. */
function saveRealCvEdit(home: string, run: { cvId: number; postingId?: number }) {
  const db = openDb(dbPath(home))
  try {
    const { resume } = getCvDetail(db, run.cvId)!
    const entry = resume.sections.find((section) => section.type === 'experience')?.entries?.[0]
    if (entry && entry.bullets.length > 0) {
      entry.bullets[0] = `Tightened: ${entry.bullets[0]}`
      const source = entry.bullet_sources?.[0]
      if (source && source.kind !== 'user') entry.bullet_sources![0] = { ...source, edited: true }
      entry.bullets.reverse()
      entry.bullet_sources?.reverse()
    }
    return saveCvEdit(db, run.cvId, { document: resume, author: 'agent', postingId: run.postingId ?? null })
  } finally {
    db.close()
  }
}

const argv = process.argv.slice(2)
const fake: Record<string, string> = {}
let first = 0
while (argv[first]?.startsWith('--fake-')) {
  const [key, value = ''] = argv[first]!.slice('--fake-'.length).split(/=(.*)/s)
  fake[key!] = value
  first += 1
}
const args = argv.slice(first)
const mode = fake.mode ?? 'ok'

const chunks: Buffer[] = []
for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
const stdin = Buffer.concat(chunks).toString('utf8')
const inherited = { CLAUDECODE: process.env.CLAUDECODE ?? null, CLAUDE_CODE_ENTRYPOINT: process.env.CLAUDE_CODE_ENTRYPOINT ?? null, JOBDUCK_TEST_KEEP: process.env.JOBDUCK_TEST_KEEP ?? null }
if (fake.out) appendFileSync(fake.out, `${JSON.stringify({ pid: process.pid, args, stdin, env: inherited })}\n`)

/** With --fake-sessions=<user home>, writes the session file real claude would, its entry point read from the env it inherited. */
if (fake.sessions) {
  const folder = join(fake.sessions, CLAUDE_PROJECTS_DIR, claudeProjectFolder(realpathSync(process.cwd())))
  mkdirSync(folder, { recursive: true })
  const resumed = args.indexOf('--resume')
  const id = resumed === -1 ? crypto.randomUUID() : args[resumed + 1]!
  const entrypoint = process.env.CLAUDE_CODE_ENTRYPOINT ?? 'sdk-cli'
  const line = { type: 'user', entrypoint, sessionId: id, message: { role: 'user', content: stdin } }
  if (resumed === -1) writeFileSync(join(folder, `${id}.jsonl`), `${JSON.stringify(line)}\n`)
}

const emit = (line: unknown) => process.stdout.write(`${JSON.stringify(line)}\n`)

if (mode === 'crash') {
  process.stderr.write('fake-claude: boom while loading the session\n')
  process.exit(1)
}

const resume = args.indexOf('--resume')
const sessionId = resume === -1 ? FAKE_SESSION_ID : args[resume + 1]!

emit({ type: 'system', subtype: 'init', session_id: sessionId, model: 'opus', tools: [] })

const toolCall = (id: string, name: string, result: string, isError = false) => {
  emit({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'tool_use', id, name: `mcp__jobduck__${name}`, input: {} }] } })
  emit({
    type: 'user',
    session_id: sessionId,
    message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: [{ type: 'text', text: result }] }] },
  })
}

if (mode === 'hang') {
  setInterval(() => undefined, 1000)
} else if (mode === 'cards' && fake.home && roleRun(stdin)) {
  const run = roleRun(stdin)!
  const { role, count } = run
  const set = saveRealDrafts(fake.home, run, toolServerSource(args))
  emit({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'text', text: `Drafting ${count} bullets for ${role.title}.` }] } })
  emit({ type: 'stream_event', session_id: sessionId, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `I wrote **${set.drafts.length} drafts** for ${role.title} at ${role.company}.` } } })
  toolCall('toolu_drafts', 'save_fact_drafts', JSON.stringify({ set_id: set.id, set }))
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'ok', permission_denials: [] })
} else if (mode === 'cards' && fake.home && stdin.includes('Skills part only')) {
  const result = proposeRealSkills(fake.home)
  emit({ type: 'stream_event', session_id: sessionId, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: `I proposed **${result.added.length} skills** from postings.` } } })
  toolCall('toolu_skills', 'propose_skills', JSON.stringify(result))
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'ok', permission_denials: [] })
} else if (mode === 'cv' && fake.home && cvRun(stdin)) {
  const cv = saveRealCvEdit(fake.home, cvRun(stdin)!)
  toolCall('toolu_cv', 'edit_cv', JSON.stringify({ cv }))
  emit({ type: 'stream_event', session_id: sessionId, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'I tightened your strongest bullet.' } } })
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'ok', permission_denials: [] })
} else if (mode === 'cv-none') {
  toolCall('toolu_cv_read', 'get_cv', JSON.stringify({ cv: { id: 1 } }))
  emit({ type: 'stream_event', session_id: sessionId, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'This CV already fits one page; I changed nothing.' } } })
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'ok', permission_denials: [] })
} else if (mode === 'cards') {
  toolCall('toolu_field', 'request_profile_field', JSON.stringify({ key: 'work_authorization', label: 'Work Authorization', reason: 'Forms ask for it.' }))
  toolCall('toolu_drafts', 'save_fact_drafts', JSON.stringify({ set_id: 4, set: { id: 4, drafts: [{ id: 1 }, { id: 2 }] } }))
  toolCall('toolu_profile', 'get_profile', JSON.stringify({ fields: { name: 'Private' } }))
  toolCall('toolu_failed', 'save_fact_drafts', 'draft set 9 not found', true)
  emit({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'ok', permission_denials: [] })
} else {
  emit({ type: 'stream_event', session_id: sessionId, event: { type: 'message_start' } })
  emit({ type: 'stream_event', session_id: sessionId, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Let me look at ' } } })
  emit({ type: 'stream_event', session_id: sessionId, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'your Acme role.' } } })
  emit({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'text', text: 'Let me look at your Acme role.' }] } })
  emit({
    type: 'assistant',
    session_id: sessionId,
    message: { content: [{ type: 'tool_use', id: 'toolu_fake_1', name: 'mcp__jobduck__save_profile_facts', input: { facts: [] } }] },
  })
  emit({ type: 'user', session_id: sessionId, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_fake_1' }] } })
  emit({
    type: 'result',
    subtype: 'success',
    is_error: false,
    session_id: sessionId,
    result: 'Let me look at your Acme role.',
    permission_denials: [{ tool_name: 'mcp__jobduck__update_profile_fact', tool_use_id: 'toolu_fake_2', tool_input: {} }],
  })
  if (mode === 'linger') setInterval(() => undefined, 1000)
}
