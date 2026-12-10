import { useCallback, useRef, useState } from 'react'
import { useFlash } from '@/hooks/use-flash'
import { useRefreshOnActive } from '@/hooks/use-refresh-on-active'
import { errorMessage, fetchJSON, isConflict, putJSON } from '@/lib/api'
import { PROFILE_DOC, SETTINGS_DOC } from '@/lib/docs'
import { MODULES } from '@/lib/forms'
import { clone } from '@/lib/paths'
import type { InboxUpload, OnboardingStatus, PermissionsView, ProfileFields, ProfileView } from '@/lib/types'
import { uploadToInbox } from '@/lib/upload'
import { DEFAULT_QUIZ, moduleChanges, quizChanges, WIZARD_STEPS, type Quiz } from '@/lib/wizard'
import {
  BASICS_CONFLICT_MESSAGE, basicsQuestionnaires, latestRevisions, permissionsChanged, profileChanges, type BasicsRevisions,
  type CountryQuestionnaire,
} from '@/lib/wizard-basics'
import {
  agreementsChanged, asksSponsorship, commonAnswersOf, commonChanges, residenceAsked, withAgreements, type CommonAnswers,
  type ResidenceKey,
} from '@/lib/wizard-common'
import { doneSummary, NOTHING_SAVED, type SavedSteps } from '@/lib/wizard-done'
import { ONBOARDING_URL, wizardStart, type WizardStart } from '@/lib/wizard-start'
import { targetsMissing, targetsOf, targetWrites, type Targets } from '@/lib/wizard-targets'
import { cn } from '@/lib/utils'
import { BasicsStep, type WizardStores } from '@/views/welcome/basics-step'
import { CommonStep } from '@/views/welcome/common-step'
import { DoneStep } from '@/views/welcome/done-step'
import { progressSegments, WIZARD_CARET } from '@/views/welcome/progress-segments'
import { ModulesStep } from '@/views/welcome/modules-step'
import { QuizStep } from '@/views/welcome/quiz-step'
import { TargetsStep } from '@/views/welcome/targets-step'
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
const COMMON_STEP = WIZARD_STEPS.indexOf('Common Questions')
const BASICS_STEP = WIZARD_STEPS.indexOf('Application Form')
const DONE_STEP = WIZARD_STEPS.indexOf('Done')

const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])

interface Common {
  answers: CommonAnswers
  stored: ProfileFields
  residence: ResidenceKey[]
  sponsorship: boolean
}

interface Basics extends BasicsRevisions {
  questionnaires: CountryQuestionnaire[]
  initial: WizardStores
  current: WizardStores
}

function Progress({ step, skipped, onBack }: { step: number; skipped: readonly number[]; onBack: (index: number) => void }) {
  return (
    <div className="space-y-3">
      <p className="text-center text-[11px] font-medium tracking-widest text-muted-foreground uppercase" aria-live="polite">
        {WIZARD_STEPS[step]}
      </p>
      <div className="flex items-center justify-center gap-1.5">
        {progressSegments(step, skipped).map(({ name, index, state, className }) => {
          if (state !== 'finished') {
            return (
              <div key={name} aria-hidden="true" className="flex items-center py-2">
                <span className={className} />
              </div>
            )
          }
          return (
            <button
              key={name}
              type="button"
              aria-label={`Back to ${name}`}
              onClick={() => onBack(index)}
              className="group flex cursor-pointer items-center py-2 outline-none"
            >
              <span className={cn(className, 'group-hover:bg-muted-foreground group-focus-visible:ring-2 group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background')} />
            </button>
          )
        })}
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
  const [start, setStart] = useState<WizardStart | null>(null)
  const [quiz, setQuiz] = useState<Quiz>(DEFAULT_QUIZ)
  const [targets, setTargets] = useState<Targets | null>(null)
  const [storedFields, setStoredFields] = useState<ProfileFields>({})
  const [modules, setModules] = useState<Record<string, boolean> | null>(null)
  const [saved, setSaved] = useState<SavedSteps>(NOTHING_SAVED)
  const [common, setCommon] = useState<Common | null>(null)
  const [basics, setBasics] = useState<Basics | null>(null)
  const [missing, setMissing] = useState<string[]>([])
  const [hasBasics, setHasBasics] = useState(false)
  const [ready, setReady] = useState(false)
  const stepRef = useRef(WELCOME_STEP)

  const goTo = (next: number) => {
    stepRef.current = next
    setStep(next)
    window.scrollTo(0, 0)
  }

  const open = useCallback(async () => {
    try {
      const [profile, permissions, status] = await Promise.all([
        fetchJSON<ProfileView>(PROFILE_DOC.url),
        fetchJSON<PermissionsView>(SETTINGS_DOC.url),
        fetchJSON<OnboardingStatus>(ONBOARDING_URL),
      ])
      const opened = wizardStart(profile, permissions, status)
      setStart(opened)
      setQuiz(opened.quiz)
      setTargets(opened.targets)
      setStoredFields(profile.fields)
      setHasBasics(opened.hasBasics)
      setModules(opened.modules)
      if (stepRef.current === DONE_STEP) {
        stepRef.current = WELCOME_STEP
        setStep(WELCOME_STEP)
        setFile(null)
        setUploaded(null)
        setSaved(NOTHING_SAVED)
        setCommon(null)
        setBasics(null)
        setMissing([])
      }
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

  const saveProfile = async (fields: ProfileFields, revision?: string) => {
    const current = revision ?? (await fetchJSON<ProfileView>(PROFILE_DOC.url)).revision
    const saved = await putJSON<ProfileView>(PROFILE_DOC.url, { fields, revision: current })
    onProfileSaved()
    return saved
  }

  const fetchStores = () => Promise.all([
    fetchJSON<ProfileView>(PROFILE_DOC.url),
    fetchJSON<PermissionsView>(SETTINGS_DOC.url),
  ])

  const enterCommon = async () => {
    const [profile, permissions] = await fetchStores()
    const hasApplicationForm = basicsQuestionnaires(list(profile.fields.locations)).length > 0
    setHasBasics(hasApplicationForm)
    setCommon({
      answers: commonAnswersOf(profile.fields, permissions.permissions),
      stored: profile.fields,
      residence: residenceAsked(profile.fields),
      sponsorship: asksSponsorship(hasApplicationForm),
    })
    goTo(COMMON_STEP)
  }

  const enterBasics = async () => {
    const [profile, permissions] = await fetchStores()
    const questionnaires = basicsQuestionnaires(list(profile.fields.locations))
    setHasBasics(questionnaires.length > 0)
    if (questionnaires.length === 0) return finish(profile)
    const stores: WizardStores = { profile: profile.fields, permissions: permissions.permissions }
    setBasics({ questionnaires, initial: stores, current: clone(stores), ...latestRevisions(profile, permissions) })
    goTo(BASICS_STEP)
  }

  const finish = (view: ProfileView) => {
    setMissing(view.missing_fields.map((field) => field.label))
    goTo(DONE_STEP)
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
    const changes = start ? quizChanges(start.quiz, quiz) : {}
    if (Object.keys(changes).length > 0) {
      const profile = await saveProfile(changes)
      setStart((prev) => prev && { ...prev, quiz, targets: targetsOf(profile.fields) })
      setTargets(targetsOf(profile.fields))
      setStoredFields(profile.fields)
      setSaved((prev) => ({ ...prev, quiz: true }))
    }
    goTo(TARGETS_STEP)
  })

  const saveTargets = () => guarded(async () => {
    const changes = start && targets ? targetWrites(start.targets, targets) : {}
    if (targets && Object.keys(changes).length > 0) {
      const profile = await saveProfile(changes)
      setStart((prev) => prev && { ...prev, targets })
      setStoredFields(profile.fields)
      setHasBasics(basicsQuestionnaires(targets.locations).length > 0)
      setSaved((prev) => ({ ...prev, targets: true }))
    }
    goTo(MODULES_STEP)
  })

  const saveModules = () => guarded(async () => {
    const changes = start && modules ? moduleChanges(start.modules, modules) : {}
    if (Object.keys(changes).length > 0) {
      const current = await fetchJSON<PermissionsView>(SETTINGS_DOC.url)
      const permissions = clone(current.permissions)
      permissions.modules = { ...permissions.modules, ...changes }
      await putJSON<PermissionsView>(SETTINGS_DOC.url, { permissions, revision: current.revision })
      onSettingsSaved()
      setStart((prev) => prev && { ...prev, modules: { ...prev.modules, ...changes } })
      setSaved((prev) => ({ ...prev, modules: true }))
    }
    await enterCommon()
  })

  const skipModules = () => guarded(enterCommon)

  const saveCommon = () => guarded(async () => {
    if (!common) return
    const permissions = await fetchJSON<PermissionsView>(SETTINGS_DOC.url)
    if (agreementsChanged(common.answers, permissions.permissions)) {
      await putJSON<PermissionsView>(SETTINGS_DOC.url, {
        permissions: withAgreements(permissions.permissions, common.answers.agreements),
        revision: permissions.revision,
      })
      onSettingsSaved()
      setSaved((prev) => ({ ...prev, common: true }))
    }
    const changes = commonChanges(common.answers, common.stored, common.sponsorship)
    if (Object.keys(changes).length > 0) {
      setStoredFields((await saveProfile(changes)).fields)
      setSaved((prev) => ({ ...prev, common: true }))
    }
    await enterBasics()
  })

  const skipCommon = () => guarded(enterBasics)

  const skipBasics = () => guarded(async () => finish(await fetchJSON<ProfileView>(PROFILE_DOC.url)))

  const rebaseBasics = async () => {
    const [profile, permissions] = await fetchStores()
    setBasics((prev) => prev && { ...prev, ...latestRevisions(profile, permissions) })
    flash(BASICS_CONFLICT_MESSAGE, true)
  }

  const saveBasics = () => guarded(async () => {
    try {
      await saveBasicsOnce()
    } catch (error) {
      if (!isConflict(error)) throw error
      await rebaseBasics()
    }
  })

  const saveBasicsOnce = async () => {
    if (!basics) return
    const { questionnaires, initial, current } = basics
    if (permissionsChanged({ ...initial, permissions: basics.savedPermissions }, current)) {
      const stored = await putJSON<PermissionsView>(SETTINGS_DOC.url, { permissions: current.permissions, revision: basics.permissionsRevision })
      setBasics((prev) => prev && { ...prev, savedPermissions: stored.permissions, permissionsRevision: stored.revision })
      onSettingsSaved()
      setSaved((prev) => ({ ...prev, basics: true }))
    }
    const changes = profileChanges(questionnaires, initial, current)
    if (Object.keys(changes).length === 0) return finish(await fetchJSON<ProfileView>(PROFILE_DOC.url))
    const profile = await saveProfile(changes, basics.profileRevision)
    setSaved((prev) => ({ ...prev, basics: true }))
    finish(profile)
  }

  return (
    <div className={cn('relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-background p-6', WIZARD_CARET)}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,var(--muted)_0%,transparent_60%)] opacity-60"
      />
      <div className="relative z-10 w-full max-w-lg space-y-8">
        <Progress step={step} skipped={hasBasics ? [] : [BASICS_STEP]} onBack={goTo} />
        {ready && (
          <div key={step}>
            {step === WELCOME_STEP && (
              <WelcomeStep
                file={file}
                noInbox={noInbox}
                profileFilled={start?.profileFilled ?? false}
                onFile={setFile}
                onSkip={() => goTo(QUIZ_STEP)}
                onContinue={uploadAndContinue}
              />
            )}
            {step === QUIZ_STEP && <QuizStep quiz={quiz} onChange={setQuiz} onContinue={saveQuiz} />}
            {step === TARGETS_STEP && targets && (
              <TargetsStep
                targets={targets}
                missing={targetsMissing(storedFields, targets)}
                onChange={setTargets}
                onSkip={() => goTo(MODULES_STEP)}
                onContinue={saveTargets}
              />
            )}
            {step === MODULES_STEP && modules && (
              <ModulesStep modules={modules} onChange={setModules} onSkip={skipModules} onContinue={saveModules} />
            )}
            {step === COMMON_STEP && common && (
              <CommonStep
                answers={common.answers}
                residence={common.residence}
                sponsorship={common.sponsorship}
                onChange={(answers) => setCommon((prev) => prev && { ...prev, answers })}
                onSkip={skipCommon}
                onContinue={saveCommon}
              />
            )}
            {step === BASICS_STEP && basics && (
              <BasicsStep
                questionnaires={basics.questionnaires}
                stores={basics.current}
                onChange={(current) => setBasics((prev) => prev && { ...prev, current })}
                onSkip={skipBasics}
                onContinue={saveBasics}
              />
            )}
            {step === DONE_STEP && (
              <DoneStep
                uploaded={uploaded}
                summary={doneSummary({
                  uploaded: uploaded?.name ?? null,
                  saved,
                  modulesOn: MODULES.filter(([key]) => modules?.[key]).length,
                  missing,
                  profileFilled: start?.profileFilled ?? false,
                })}
              />
            )}
          </div>
        )}
      </div>
    </div>
  )
}
