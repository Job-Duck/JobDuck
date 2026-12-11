import { SegmentedToggle } from '@/components/fields/segmented-toggle'
import { cn } from '@/lib/utils'
import { isToggle, SLIDER_MAX, SLIDER_MIDPOINT, type Question, type Quiz } from '@/lib/wizard'

interface QuizQuestionProps {
  /** Prefixes the slider's id, so two forms showing the same question never share an id. */
  idPrefix: string
  question: Question
  quiz: Quiz
  onChange: (quiz: Quiz) => void
}

export function QuizQuestionHead({ question }: { question: Question }) {
  return (
    <div>
      <h3 className="text-sm font-semibold">{question.title}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{question.subtitle}</p>
    </div>
  )
}

/** One Career DNA question: a toggle for a choice, a slider between two poles otherwise. */
export function QuizQuestionControl({ idPrefix, question, quiz, onChange }: QuizQuestionProps) {
  if (isToggle(question)) {
    return (
      <SegmentedToggle
        label={question.title}
        options={question.options}
        value={quiz[question.key]}
        onChange={(value) => onChange({ ...quiz, [question.key]: value })}
      />
    )
  }
  const value = quiz[question.key]
  return (
    <div className="space-y-2.5">
      <div className="relative flex h-10 items-center">
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-foreground/80 transition-all duration-150 ease-out"
            style={{ width: `${value}%` }}
          />
        </div>
        <input
          id={`${idPrefix}-${question.key}`}
          type="range"
          min={0}
          max={SLIDER_MAX}
          step={1}
          aria-label={question.title}
          value={value}
          onChange={(event) => onChange({ ...quiz, [question.key]: Number(event.target.value) })}
          className="peer absolute inset-0 w-full cursor-pointer opacity-0"
        />
        <div
          className="pointer-events-none absolute top-1/2 -translate-y-1/2 transition-all duration-150 ease-out peer-focus-visible:*:ring-3 peer-focus-visible:*:ring-ring/50"
          style={{ left: `calc(${value}% - 9px)` }}
        >
          <div className="size-[18px] rounded-full border-2 border-foreground bg-background shadow-sm transition-shadow hover:shadow-md" />
        </div>
      </div>
      <div className="flex justify-between gap-4">
        <span className={cn('text-[11px] font-medium transition-colors duration-200', value <= SLIDER_MIDPOINT ? 'text-foreground' : 'text-muted-foreground')}>
          {question.left}
        </span>
        <span className={cn('text-right text-[11px] font-medium transition-colors duration-200', value >= SLIDER_MIDPOINT ? 'text-foreground' : 'text-muted-foreground')}>
          {question.right}
        </span>
      </div>
    </div>
  )
}
