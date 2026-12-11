import { GanCard, GanCardContent, GanCardDescription, GanCardHeader, GanCardTitle } from '@/components/composed/gan-card'
import { QuizQuestionControl, QuizQuestionHead } from '@/components/fields/quiz-question'
import type { Draft, SettingsGroup } from '@/lib/forms'
import { withQuiz } from '@/lib/settings-questions'
import { QUIZ, quizOf } from '@/lib/wizard'

interface CareerDnaCardProps {
  formName: string
  group: SettingsGroup
  profile: Draft
  onChange: (profile: Draft) => void
}

/** The welcome wizard's Career DNA questions, drawn with the wizard's own controls and saved to the profile. */
export function CareerDnaCard({ formName, group, profile, onChange }: CareerDnaCardProps) {
  const quiz = quizOf(profile)
  return (
    <GanCard variant="static">
      <GanCardHeader>
        <GanCardTitle><h2>{group.title}</h2></GanCardTitle>
        {group.help && <GanCardDescription>{group.help}</GanCardDescription>}
      </GanCardHeader>
      <GanCardContent className="space-y-6">
        {QUIZ.map((question) => (
          <div key={question.key} className="space-y-3">
            <QuizQuestionHead question={question} />
            <QuizQuestionControl
              idPrefix={`${formName}-career-dna`}
              question={question}
              quiz={quiz}
              onChange={(next) => onChange(withQuiz(profile, next))}
            />
          </div>
        ))}
      </GanCardContent>
    </GanCard>
  )
}
