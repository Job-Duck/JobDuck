import { WORK_MODES } from '../../../src/engine/posting/fields'
import { COMPANY_STAGES, schemaOptions } from './forms'
import { MAX_UPLOAD_BYTES } from './inbox'
import { sameValue } from './paths'
import type { ProfileFields } from './types'

export const WIZARD_STEPS = ['Welcome', 'Career DNA', 'Targets', 'Modules', 'Common Questions', 'Application Form', 'Done'] as const
export const RESUME_TYPES = ['.pdf', '.docx', '.md', '.txt'] as const
export const ANY = 'any'

export const WELCOME_COPY = {
  empty: {
    intro: "Tell Job Duck who you are. Your resume goes into your workspace's inbox/ folder, not to a server.",
    dropHint: 'PDF, DOCX, Markdown or text — completely optional',
    footnote: 'No resume handy? Skip this, then tell your agent "import my LinkedIn". It reads your own LinkedIn profile, read-only.',
  },
  filled: {
    intro: 'Your profile is already filled in. Continue keeps it as it is, and every step shows the answers you saved.',
    dropHint: 'PDF, DOCX, Markdown or text — only to import something new',
    footnote: 'Nothing changes unless you edit it. Each step saves only what you change.',
  },
} as const

export interface Quiz {
  builder: number
  team: string
  mode: string
  risk: number
  motivation: number
}

export const SLIDER_MAX = 100
export const SLIDER_MIDPOINT = SLIDER_MAX / 2
const LEANS_LOW_BELOW = 34
const LEANS_HIGH_ABOVE = 66
const FIRST_LATE_COMPANY_STAGE = COMPANY_STAGES.indexOf('growth')

const LEANS_LOW_AT = Math.floor(LEANS_LOW_BELOW / 2)
const LEANS_HIGH_AT = Math.ceil((LEANS_HIGH_ABOVE + SLIDER_MAX) / 2)

export const DEFAULT_QUIZ: Quiz = { builder: SLIDER_MIDPOINT, team: 'small', mode: 'remote', risk: SLIDER_MIDPOINT, motivation: SLIDER_MIDPOINT }

interface SliderQuestion {
  key: 'builder' | 'risk' | 'motivation'
  title: string
  subtitle: string
  left: string
  right: string
}

interface ToggleQuestion {
  key: 'team' | 'mode'
  title: string
  subtitle: string
  options: readonly (readonly [string, string])[]
}

export type Question = SliderQuestion | ToggleQuestion

export const QUIZ: readonly Question[] = [
  { key: 'builder', title: 'Build New or Improve?', subtitle: 'Do You Like Starting Things From Scratch, or Making Existing Things Better?', left: 'Start From Scratch', right: 'Improve What Exists' },
  { key: 'risk', title: 'Startup or Established Company?', subtitle: 'What Kind Of Environment Fits You?', left: 'Startup', right: 'Established Company' },
  { key: 'team', title: 'Team Size', subtitle: 'Where Do You Do Your Best Work?', options: [['small', 'Small Teams'], ['large', 'Large Orgs'], [ANY, 'Any']] },
  { key: 'mode', title: 'Work Mode', subtitle: 'How Do You Prefer To Work?', options: [...schemaOptions('work_modes'), [ANY, 'Any']] },
  { key: 'motivation', title: 'What Drives You?', subtitle: 'What Matters Most In Your Next Move?', left: 'Learning And Growth', right: 'Pay' },
]

export const isToggle = (question: Question): question is ToggleQuestion => 'options' in question

export const workModesOf = (mode: string): string[] => (mode === ANY ? [...WORK_MODES] : [mode])

export function modeOf(workModes: readonly string[]): string | undefined {
  if (WORK_MODES.every((mode) => workModes.includes(mode))) return ANY
  const first = workModes[0]
  return first !== undefined && (WORK_MODES as readonly string[]).includes(first) ? first : undefined
}

export const extension = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot < 0 ? '' : name.slice(dot).toLowerCase()
}

export const companyStages = (risk: number): string[] =>
  risk < LEANS_LOW_BELOW
    ? COMPANY_STAGES.slice(0, FIRST_LATE_COMPANY_STAGE)
    : risk > LEANS_HIGH_ABOVE ? COMPANY_STAGES.slice(FIRST_LATE_COMPANY_STAGE) : []

export function careerDna(quiz: Quiz): string {
  return QUIZ.map((question) => {
    const title = question.title.replace(/\?$/, '')
    if (isToggle(question)) {
      const value = quiz[question.key]
      return `- ${title}: ${question.options.find(([option]) => option === value)?.[1] ?? value}`
    }
    const value = quiz[question.key]
    const lean = value < LEANS_LOW_BELOW ? `leans ${question.left}` : value > LEANS_HIGH_ABOVE ? `leans ${question.right}` : 'balanced'
    return `- ${title}: ${value}/${SLIDER_MAX}, ${lean} (0 = ${question.left}, ${SLIDER_MAX} = ${question.right})`
  }).join('\n')
}

const dnaAnswer = (dna: string, question: Question): string | undefined => {
  const prefix = `- ${question.title.replace(/\?$/, '')}: `
  return dna.split('\n').find((line) => line.startsWith(prefix))?.slice(prefix.length)
}

function dnaQuiz(dna: unknown): Partial<Quiz> {
  if (typeof dna !== 'string') return {}
  const quiz: Record<string, string | number> = {}
  for (const question of QUIZ) {
    const answer = dnaAnswer(dna, question)
    if (answer === undefined) continue
    if (isToggle(question)) {
      const option = question.options.find(([, label]) => label === answer)
      if (option) quiz[question.key] = option[0]
      continue
    }
    const value = Number(/^(\d+)\//.exec(answer)?.[1])
    if (Number.isInteger(value) && value >= 0 && value <= SLIDER_MAX) quiz[question.key] = value
  }
  return quiz as Partial<Quiz>
}

function riskOf(stages: unknown, dnaRisk: number | undefined): number | undefined {
  if (!Array.isArray(stages)) return dnaRisk
  if (dnaRisk !== undefined && sameValue(companyStages(dnaRisk), stages)) return dnaRisk
  return [LEANS_LOW_AT, SLIDER_MIDPOINT, LEANS_HIGH_AT].find((risk) => sameValue(companyStages(risk), stages)) ?? DEFAULT_QUIZ.risk
}

const defined = <T extends object>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as Partial<T>

export function quizOf(fields: ProfileFields): Quiz {
  const dna = dnaQuiz(fields.career_dna)
  const workModes = Array.isArray(fields.work_modes) ? fields.work_modes.map(String) : []
  return {
    ...DEFAULT_QUIZ,
    ...dna,
    ...defined({ mode: modeOf(workModes) ?? dna.mode, risk: riskOf(fields.company_stages, dna.risk) }),
  }
}

export function quizChanges(initial: Quiz, current: Quiz): ProfileFields {
  if (sameValue(initial, current)) return {}
  return {
    ...(current.mode !== initial.mode && { work_modes: workModesOf(current.mode) }),
    ...(current.risk !== initial.risk && { company_stages: companyStages(current.risk) }),
    career_dna: careerDna(current),
  }
}

export function moduleChanges(initial: Record<string, boolean>, current: Record<string, boolean>): Record<string, boolean> {
  return Object.fromEntries(Object.entries(current).filter(([key, on]) => initial[key] !== on))
}

export function inboxProblem(file: File): string | undefined {
  if (!(RESUME_TYPES as readonly string[]).includes(extension(file.name))) return `Use one of ${RESUME_TYPES.join(', ')}.`
  if (file.size > MAX_UPLOAD_BYTES) return 'That file is over 15 MB. Put it in inbox/ yourself instead.'
  return undefined
}
