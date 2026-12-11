import { useEffect } from 'react'
import { go } from '@/hooks/use-hash-route'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import { PageTour } from '@/components/page-tour'
import { ModeCard } from '@/components/settings/mode-card'
import { useProfileForm } from '@/components/settings/profile-form-context'
import { SettingsAndProfileSaveBar, SettingsGroups } from '@/components/settings/settings-groups'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { DocForm } from '@/hooks/use-doc-form'
import { MODE_TAB, settingsTab, visibleSettingsTabs } from '@/lib/forms'
import type { SettingsFileView } from '@/lib/types'

export function SettingsView({ form, active, section }: { form: DocForm<SettingsFileView>; active: boolean; section: string | null }) {
  const { loaded, load, view, draft, original, version, setDraft, loadError } = form
  const profile = useProfileForm()
  const { loaded: profileLoaded, load: loadProfile } = profile

  useEffect(() => {
    if (active && !loaded) void load()
  }, [active, loaded, load])

  useEffect(() => {
    if (active && !profileLoaded) void loadProfile()
  }, [active, profileLoaded, loadProfile])

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="space-y-6">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Manage what Job Duck may do on your behalf, and every answer the welcome wizard asks.
        </p>
        <Separator />
      </div>

      {loadError && <LoadError message={loadError} onRetry={() => void load()} />}

      {!view || !draft ? (!loadError && <LoadSkeleton />) : (
        <div key={`${version}-${profile.version}`} className="space-y-6">
          <Tabs value={settingsTab(section, draft)} onValueChange={(tab) => go('settings', String(tab))}>
            <TabsList variant="line" aria-label="Settings sections" data-tour="settings-tabs" className="max-w-full justify-start overflow-x-auto">
              {visibleSettingsTabs(draft).map(([id, label]) => <TabsTrigger key={id} value={id}>{label}</TabsTrigger>)}
            </TabsList>
            {visibleSettingsTabs(draft).map(([id]) => (
              <TabsContent key={id} value={id} data-tour={id === MODE_TAB ? 'settings-mode' : undefined} className="flex flex-col gap-6 pt-4">
                {id === MODE_TAB && original && <ModeCard draft={draft} original={original} onChange={setDraft} />}
                <SettingsGroups formName="settings" tab={id} draft={draft} onChange={setDraft} />
              </TabsContent>
            ))}
          </Tabs>
          <div data-tour="settings-save"><SettingsAndProfileSaveBar forms={[form, profile]} /></div>
          <p data-tour="settings-path" className="text-xs text-muted-foreground">Settings are stored in {view.path}; profile answers in your Job Duck database.</p>
        </div>
      )}
      <PageTour page="settings" active={active} ready={Boolean(view && draft)} />
    </div>
  )
}
