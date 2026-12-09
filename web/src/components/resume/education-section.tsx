import type { Section } from '@/lib/cvs'

export function EducationSection({ section }: { section: Section }) {
  return (
    <>
      {(section.education_entries ?? []).map((entry, index) => (
        <div key={index} className="mb-3 break-inside-avoid">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="mt-3 mb-0.5 text-sm font-semibold text-neutral-950 print:text-xs">{entry.degree}</h3>
            {entry.dates && <span className="shrink-0 text-xs whitespace-nowrap text-neutral-600">{entry.dates}</span>}
          </div>
          <p className="mb-1 text-[13px] text-neutral-700">
            <span className="font-semibold">{entry.school}</span>
            {entry.gpa && <>{' · GPA: '}{entry.gpa}</>}
          </p>
          {entry.details && entry.details.length > 0 && (
            <ul className="my-1 list-disc ps-4">
              {entry.details.map((detail, detailIndex) => <li key={detailIndex} className="my-0.5 ps-0.5">{detail}</li>)}
            </ul>
          )}
        </div>
      ))}
    </>
  )
}
