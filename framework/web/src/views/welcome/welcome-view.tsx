import { useCallback, useRef, useState } from 'react'
import { useFlash } from '@/hooks/use-flash'
import { useRefreshOnActive } from '@/hooks/use-refresh-on-active'
import { errorMessage, fetchJSON, isConflict, putJSON } from '@/lib/api'
import { PROFILE_DOC, SETTINGS_DOC } from '@/lib/docs'
import { MODULES } from '@/lib/forms'
import { clone } from '@/lib/paths'
import type { FrontMatter, InboxUpload, PermissionsView, ProfileView } from '@/lib/types'
import { uploadToInbox } from '@/lib/upload'
import { careerDna, companyStages, DEFAULT_QUIZ, modeOf, WIZARD_STEPS, workModesOf, type Quiz } from '@/lib/wizard'
import { doneSummary, NOTHING_SAVED, type SavedSteps } from '@/lib/wizard-done'
import { cn } from '@/lib/utils'
import { DoneStep } from '@/views/welcome/done-step'
import { ModulesStep } from '@/views/welcome/modules-step'
import { QuizStep } from '@/views/welcome/quiz-step'
import { TargetsStep, type Targets } from '@/views/welcome/targets-step'
import { WelcomeStep } from '@/views/welcome/welcome-step'

interface WelcomeViewProps {
  active: boolean
  onProfileSaved: () => void
  onSettingsSaved: () => void
}

const WELCOME_STEP = WIZARD_STEPS.indexOf('Welcome')
const QUIZ_STEP = WIZARD_STEPS.indexOf('Career DNA')
const TARGETS_STEP = WIZARD_STEPS.indexOf('Targets')
const MODULES_STEP = WIZARD_STEPS.indexOf('Modules')
const DONE_STEP = WIZARD_STEPS.indexOf('Done')

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])

const targetsOf = (front: FrontMatter): Targets => ({
  target_titles: list(front.target_titles),
  locations: list(front.locations),
  seniority: list(front.seniority),
  pay_floor: Number(front.pay_floor) || 0,
})

function Progress({ step }: { step: number }) {
  return (
    <div className="space-y-3">
      <p className="text-center text-[11px] font-medium tracking-widest text-muted-foreground uppercase" aria-live="polite">
        {WIZARD_STEPS[step]}
      </p>
      <div className="flex justify-center gap-1.5" aria-hidden="true">
        {WIZARD_STEPS.map((name, index) => (
          <div
            key={name}
            className={cn('h-0.5 rounded-full transition-all duration-500', index <= step ? 'w-14 bg-foreground' : 'w-10 bg-border')}
          />
        ))}
      </div>
    </div>
  )
}

export function WelcomeView({ active, onProfileSaved, onSettingsSaved }: WelcomeViewProps) {
  const flash = useFlash()
  const [step, setStep] = useState(WELCOME_STEP)
  const [file, setFile] = useState<File | null>(null)
  const [uploaded, setUploaded] = useState<InboxUpload | null>(null)
  const [noInbox, setNoInbox] = useState(false)
  const [quiz, setQuiz] = useState<Quiz>(DEFAULT_QUIZ)
  const [targets, setTargets] = useState<Targets | null>(null)
  const [modules, setModules] = useState<Record<string, boolean> | null>(null)
  const [saved, setSaved] = useState<SavedSteps>(NOTHING_SAVED)
  const [ready, setReady] = useState(false)
  const stepRef = useRef(WELCOME_STEP)

  const goTo = (next: number) => {
    stepRef.current = next
    setStep(next)
    window.scrollTo(0, 0)
  }

  const open = useCallback(async () => {
    try {
      const [profile, permissions] = await Promise.all([
        fetchJSON<ProfileView>(PROFILE_DOC.url),
        fetchJSON<PermissionsView>(SETTINGS_DOC.url),
      ])
      setTargets(targetsOf(profile.front_matter))
      setModules({ ...permissions.permissions.modules })
      if (stepRef.current === DONE_STEP) {
        stepRef.current = WELCOME_STEP
        setStep(WELCOME_STEP)
        setFile(null)
        setUploaded(null)
        setSaved(NOTHING_SAVED)
      }
      const mode = modeOf(list(profile.front_matter.work_modes))
      if (mode) setQuiz((prev) => ({ ...prev, mode }))
      setReady(true)
    } catch (error) {
      flash(errorMessage(error), true)
    }
  }, [flash])

  useRefreshOnActive(open, active)

  const guarded = async (work: () => Promise<void>) => {
    try {
      await work()
    } catch (error) {
      flash(errorMessage(error), true)
    }
  }

  const saveProfile = async (frontMatter: FrontMatter, sections: Record<string, string>) => {
    const current = await fetchJSON<ProfileView>(PROFILE_DOC.url)
    const saved = await putJSON<ProfileView>(PROFILE_DOC.url, { front_matter: frontMatter, sections, revision: current.revision })
    onProfileSaved()
    return saved
  }

  const uploadAndContinue = async () => {
    if (!file || noInbox) return goTo(QUIZ_STEP)
    try {
      const result = await uploadToInbox(file)
      setUploaded(result)
      setFile(null)
      flash(`Saved to inbox/${result.name}.`)
      goTo(QUIZ_STEP)
    } catch (error) {
      if (!isConflict(error)) return flash(errorMessage(error), true)
      setNoInbox(true)
    }
  }

  const saveQuiz = () => guarded(async () => {
    const profile = await saveProfile(
      { work_modes: workModesOf(quiz.mode), company_stages: companyStages(quiz.risk) },
      { 'Career DNA': careerDna(quiz) },
    )
    setTargets(targetsOf(profile.front_matter))
    setSaved((prev) => ({ ...prev, quiz: true }))
    goTo(TARGETS_STEP)
  })

  const saveTargets = () => guarded(async () => {
    if (targets) {
      await saveProfile({ ...targets }, {})
      setSaved((prev) => ({ ...prev, targets: true }))
    }
    goTo(MODULES_STEP)
  })

  const saveModules = () => guarded(async () => {
    const current = await fetchJSON<PermissionsView>(SETTINGS_DOC.url)
    const permissions = clone(current.permissions)
    permissions.modules = { ...permissions.modules, ...modules }
    await putJSON<PermissionsView>(SETTINGS_DOC.url, { permissions, revision: current.revision })
    onSettingsSaved()
    setSaved((prev) => ({ ...prev, modules: true }))
    goTo(DONE_STEP)
  })

  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-background p-6">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--muted)_0%,transparent_60%)] opacity-60"
      />
      <div className="relative z-10 w-full max-w-lg space-y-8">
        <Progress step={step} />
        {ready && (
          <div key={step}>
            {step === WELCOME_STEP && (
              <WelcomeStep file={file} noInbox={noInbox} onFile={setFile} onSkip={() => goTo(QUIZ_STEP)} onContinue={uploadAndContinue} />
            )}
            {step === QUIZ_STEP && <QuizStep quiz={quiz} onChange={setQuiz} onContinue={saveQuiz} />}
            {step === TARGETS_STEP && targets && (
              <TargetsStep targets={targets} onChange={setTargets} onSkip={() => goTo(MODULES_STEP)} onContinue={saveTargets} />
            )}
            {step === MODULES_STEP && modules && (
              <ModulesStep modules={modules} onChange={setModules} onSkip={() => goTo(DONE_STEP)} onContinue={saveModules} />
            )}
            {step === DONE_STEP && (
              <DoneStep
                uploaded={uploaded}
                summary={doneSummary({
                  uploaded: uploaded?.name ?? null,
                  saved,
                  modulesOn: MODULES.filter(([key]) => modules?.[key]).length,
                })}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
