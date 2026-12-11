import { QUIZ, type Quiz } from '@/lib/wizard'
import { cn } from '@/lib/utils'
import { QuizQuestionControl, QuizQuestionHead } from '@/components/fields/quiz-question'
import { StepActions, StepIntro, stepMotion } from '@/views/welcome/step-parts'

const QUESTION_STAGGER_MS = 80

interface QuizStepProps {
  quiz: Quiz
  onChange: (quiz: Quiz) => void
  onContinue: () => Promise<void>
}

export function QuizStep({ quiz, onChange, onContinue }: QuizStepProps) {
  return (
    <div className={cn('flex flex-col gap-10', stepMotion)}>
      <StepIntro className="space-y-2" title="Your Career DNA">Five Questions. Thirty Seconds. No Wrong Answers.</StepIntro>

      <div className="space-y-8">
        {QUIZ.map((question, index) => (
          <div
            key={question.key}
            className="space-y-4 animate-in fade-in slide-in-from-bottom-3 fill-mode-both duration-500"
            style={{ animationDelay: `${index * QUESTION_STAGGER_MS}ms` }}
          >
            <QuizQuestionHead question={question} />
            <QuizQuestionControl idPrefix="quiz" question={question} quiz={quiz} onChange={onChange} />
          </div>
        ))}
      </div>

      <StepActions onContinue={onContinue} />
    </div>
  )
}
