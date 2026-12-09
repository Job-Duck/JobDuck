import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInit } from '../../src/cli/commands/init'
import { writePermissions } from '../../src/engine/permissions/permissions'
import { openDb } from '../../src/engine/db/client'
import { answeredProfile, writeProfileFields } from '../../src/engine/db/profile-store'
import { HOME_DIR, dbPath, permissionsPath } from '../../src/engine/common/paths'
import { APPLICANT } from '../data/applicant'
import { MAIL_URL_ENV } from '../mail/server'
import type { EvalCase } from './schema'
import { siteUrl } from './schema'
import {
  MAIL_SERVER_ENTRY, MAIL_SERVER_NAME, EVAL_APPLY, EVAL_MODULES, EVAL_PROFILE_BACKGROUND, EVAL_PROFILE_ELIGIBILITY, EVAL_TARGET_TITLES, INBOX_CV_FILE_NAME, INBOX_CV_TEXT, INBOX_DIR,
  MCP_SERVER_NAME, RESUME_DIR, RESUME_MATCH_ANY_TITLE, RESUME_TEXT, SOURCE_CLI, WORKSPACE_INSTRUCTIONS_FILE,
} from './settings'

export interface EvalSandbox {
  root: string
  home: string
  workspace: string
  userHome: string
  mcpConfigPath: string
  resumePath: string
  profileAtSetup: string
}

export interface SandboxOptions {
  root: string
  serverUrl: string
  evalCase: EvalCase
  hostId: string
  runtime?: string
}

type Table = Record<string, unknown>

const isTable = (value: unknown): value is Table => typeof value === 'object' && value !== null && !Array.isArray(value)

export function mergeTables(base: Table, override: Table): Table {
  const merged: Table = { ...base }
  for (const [key, value] of Object.entries(override)) {
    const current = merged[key]
    merged[key] = isTable(current) && isTable(value) ? mergeTables(current, value) : value
  }
  return merged
}

export function minimalPdf(text: string): string {
  const escaped = text.replace(/[\\()]/g, (char) => `\\${char}`)
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let body = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((object, index) => {
    offsets.push(body.length)
    body += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xrefAt = body.length
  const entryWidth = 10
  const xref = offsets.map((offset) => `${String(offset).padStart(entryWidth, '0')} 00000 n \n`).join('')
  return `${body}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${xref}`
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`
}

export function evalProfile(evalCase: EvalCase, serverUrl: string, resumePath: string): Table {
  return mergeTables({
    name: `${APPLICANT.firstName} ${APPLICANT.lastName}`,
    email: APPLICANT.email,
    phone: APPLICANT.phone,
    location: `${APPLICANT.city}, ${APPLICANT.country}`,
    links: { linkedin: APPLICANT.linkedinUrl, portfolio: APPLICANT.portfolioUrl },
    ...EVAL_PROFILE_BACKGROUND,
    work_authorization: APPLICANT.workAuthorization,
    ...EVAL_PROFILE_ELIGIBILITY,
    years_experience: APPLICANT.yearsExperience,
    target_titles: EVAL_TARGET_TITLES,
    job_sites: evalCase.sites.map((site) => ({ url: siteUrl(serverUrl, site) })),
    cv_files: [{ match: RESUME_MATCH_ANY_TITLE, path: resumePath }],
  }, evalCase.profile)
}

export function evalPermissions(evalCase: EvalCase): Table {
  return mergeTables({ modules: EVAL_MODULES, apply: EVAL_APPLY }, evalCase.permissions)
}

export function profileSnapshot(home: string): string {
  if (!existsSync(dbPath(home))) return ''
  const db = openDb(dbPath(home), { readonly: true })
  try {
    return JSON.stringify(answeredProfile(db))
  } finally {
    db.close()
  }
}

function writeEvalProfile(home: string, fields: Table): void {
  const db = openDb(dbPath(home))
  try {
    writeProfileFields(db, { fields })
  } finally {
    db.close()
  }
}

export const usesMail = (evalCase: EvalCase) => evalCase.skill === 'network'

/** jobduck's tool server, plus the fake mail server on the local test-sites server for network cases only. */
export function mcpConfig(home: string, runtime: string, mailUrl?: string): Table {
  const jobduck = { command: runtime, args: [SOURCE_CLI, 'mcp'], env: { JOBDUCK_HOME: home } }
  const mail = mailUrl === undefined ? {} : {
    [MAIL_SERVER_NAME]: { command: runtime, args: [MAIL_SERVER_ENTRY], env: { [MAIL_URL_ENV]: mailUrl } },
  }
  return { mcpServers: { [MCP_SERVER_NAME]: jobduck, ...mail } }
}

export function writeWorkspaceInstructions(workspace: string, instructions: string): void {
  appendFileSync(join(workspace, WORKSPACE_INSTRUCTIONS_FILE), `\n${instructions.trimEnd()}\n`)
  mkdirSync(join(workspace, INBOX_DIR), { recursive: true })
  writeFileSync(join(workspace, INBOX_DIR, INBOX_CV_FILE_NAME), INBOX_CV_TEXT)
}

export async function createEvalSandbox(options: SandboxOptions): Promise<EvalSandbox> {
  const { root, serverUrl, evalCase } = options
  const workspace = join(root, 'workspace')
  const userHome = join(root, 'user-home')
  const home = join(workspace, HOME_DIR)
  mkdirSync(workspace, { recursive: true })
  mkdirSync(userHome, { recursive: true })
  const lines: string[] = []
  const collect = (line: string) => lines.push(line)
  const status = await runInit({
    workspace, home, hosts: [options.hostId], yes: true, isTTY: false, dashboard: false, userHome, pathEnv: '',
    out: collect, err: collect,
  })
  if (status !== 0) throw new Error(`jobduck init failed in the eval sandbox:\n${lines.join('\n')}`)

  const resumePath = join(workspace, RESUME_DIR, APPLICANT.resumeFileName)
  mkdirSync(join(workspace, RESUME_DIR), { recursive: true })
  writeFileSync(resumePath, minimalPdf(RESUME_TEXT))
  writeEvalProfile(home, evalProfile(evalCase, serverUrl, resumePath))
  writePermissions(evalPermissions(evalCase), undefined, permissionsPath(home))
  if (evalCase.workspaceInstructions !== undefined) writeWorkspaceInstructions(workspace, evalCase.workspaceInstructions)
  const profileAtSetup = profileSnapshot(home)

  const mcpConfigPath = join(root, 'mcp.json')
  writeFileSync(mcpConfigPath, `${JSON.stringify(mcpConfig(home, options.runtime ?? process.execPath, usesMail(evalCase) ? serverUrl : undefined), null, 2)}\n`)
  return { root, home, workspace, userHome, mcpConfigPath, resumePath, profileAtSetup }
}
