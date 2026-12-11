import { useState } from 'react'
import { SettingsIcon } from 'lucide-react'
import { LoadError, LoadSkeleton } from '@/components/load-states'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { MODE_TAB, type SettingsTabId, settingsTabLabel, tabEditsProfile, visibleSettingsGroups } from '@/lib/forms'
import { hashFor } from '@/lib/routing'
import { ModeCard } from './mode-card'
import { useProfileForm } from './profile-form-context'
import { useSettingsForm } from './settings-form-context'
import { SettingsAndProfileSaveBar, SettingsGroups, SettingsSaveBar } from './settings-groups'

const MODULES_HREF = hashFor({ view: 'settings', section: 'general' })

/** A page header's Settings button: opens that page's tab of the settings in a sheet, saved like the Settings page. */
export function PageSettingsButton({ tab }: { tab: SettingsTabId }) {
  const form = useSettingsForm()
  const profile = useProfileForm()
  const [open, setOpen] = useState(false)
  const { draft, original, loadError, setDraft } = form
  const label = settingsTabLabel(tab)
  const withProfile = tabEditsProfile(tab)

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (next && !form.dirty) void form.load()
    if (next && withProfile && !profile.dirty) void profile.load()
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <Button type="button" variant="outline" size="sm" data-tour={`${tab}-settings`} onClick={() => onOpenChange(true)}>
        <SettingsIcon data-icon="inline-start" aria-hidden />
        Settings
      </Button>
      <SheetContent className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="pr-10">
          <SheetTitle>{label} Settings</SheetTitle>
          <SheetDescription>Also on the Settings page, under {label}. Save to keep your changes.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-4">
          {loadError && <LoadError message={loadError} onRetry={() => void form.load()} />}
          {!draft
            ? !loadError && <LoadSkeleton />
            : visibleSettingsGroups(tab, draft).length === 0
              ? (
                <p className="text-sm text-muted-foreground">
                  These settings show once their module is on.{' '}
                  <a href={MODULES_HREF} className="underline underline-offset-4" onClick={() => setOpen(false)}>Turn It On In Settings</a>
                </p>
              )
              : (
                <>
                  {tab === MODE_TAB && original && <ModeCard draft={draft} original={original} onChange={setDraft} />}
                  <SettingsGroups
                    key={`${form.version}-${profile.version}`}
                    formName={`settings-sheet-${tab}`}
                    tab={tab}
                    draft={draft}
                    onChange={setDraft}
                  />
                </>
              )}
        </div>
        {draft && (
          <SheetFooter className="border-t">
            {withProfile ? <SettingsAndProfileSaveBar forms={[form, profile]} /> : <SettingsSaveBar form={form} />}
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  )
}
