import type { Section } from '@/lib/cvs'
import { EducationSection } from './education-section'
import { EntrySection } from './entry-section'
import { ListSection } from './list-section'
import { ReferencesSection } from './references-section'
import { SkillsSection } from './skills-section'
import { TextSection } from './text-section'

export function SectionRenderer({ section }: { section: Section }) {
  switch (section.type) {
    case 'experience':
    case 'volunteer':
    case 'teaching':
    case 'projects':
      return <EntrySection section={section} />
    case 'skills':
    case 'technical_skills':
    case 'soft_skills':
      return <SkillsSection section={section} />
    case 'education':
      return <EducationSection section={section} />
    case 'honours_awards':
    case 'achievements':
    case 'interests':
    case 'organizations':
    case 'causes':
    case 'certifications':
    case 'languages':
      return <ListSection section={section} />
    case 'references':
      return <ReferencesSection section={section} />
    default:
      return <TextSection section={section} />
  }
}
