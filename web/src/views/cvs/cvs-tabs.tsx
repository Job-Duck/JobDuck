import { PageSettingsButton } from '@/components/settings/page-settings-button'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CVS_TABS, type CvsTab, cvsTab, cvsTabHref } from '@/lib/cvs'
import { draftSetIdFromQuery } from '@/lib/fact-drafts'
import { FactsView } from '@/views/facts/facts-view'
import { useProfileFacts } from '@/views/facts/use-profile-facts'
import { SkillsView } from '@/views/skills/skills-view'
import { useProfileSkills } from '@/views/skills/use-profile-skills'
import { CvsView } from './cvs-view'

interface CvsTabsProps {
  active: boolean
  section: string | null
  query?: string
  experience: unknown
  onProfileSaved: () => void
}

/** The CVs page: the saved CVs, and the Experience Facts and Skills they are built from, one tab each. */
export function CvsTabs({ active, section, query, experience, onProfileSaved }: CvsTabsProps) {
  const tab = cvsTab(section)
  const facts = useProfileFacts(active, active && tab === 'facts')
  const skills = useProfileSkills(active)
  const proposed: Readonly<Record<CvsTab, number>> = {
    cvs: 0,
    facts: facts.facts.filter((fact) => fact.status === 'proposed').length,
    skills: skills.skills.filter((skill) => skill.status === 'proposed').length,
  }

  return (
    <Tabs value={tab} onValueChange={(next) => { window.location.hash = cvsTabHref(next as CvsTab) }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TabsList variant="line" aria-label="CVs page sections" data-tour="cvs-tabs" className="max-w-full justify-start overflow-x-auto">
          {CVS_TABS.map(({ id, label }) => (
            <TabsTrigger key={id} value={id}>
              {label}
              {proposed[id] > 0 && (
                <Badge variant="secondary" className="tabular-nums">
                  {proposed[id]}<span className="sr-only"> proposed</span>
                </Badge>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        <PageSettingsButton tab="cvs" />
      </div>
      <TabsContent value="cvs" keepMounted className="pt-2">
        <CvsView active={active && tab === 'cvs'} />
      </TabsContent>
      <TabsContent value="facts" keepMounted className="pt-2">
        <FactsView
          {...facts}
          active={active && tab === 'facts'}
          experience={experience}
          draftSetId={draftSetIdFromQuery(query)}
          onProfileSaved={onProfileSaved}
        />
      </TabsContent>
      <TabsContent value="skills" keepMounted className="pt-2">
        <SkillsView {...skills} active={active && tab === 'skills'} />
      </TabsContent>
    </Tabs>
  )
}
