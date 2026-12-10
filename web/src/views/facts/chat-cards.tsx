import { useEffect, useState } from 'react'
import { CheckIcon, ClipboardListIcon, LoaderCircleIcon, SaveIcon } from 'lucide-react'
import { FieldControl } from '@/components/fields/field-control'
import { Button } from '@/components/ui/button'
import { draftsHref, type DraftsCard, type FieldRequestCard } from '@/lib/agent-chat'
import { errorMessage, fetchJSON, putJSON } from '@/lib/api'
import { changedFields, profileField, withField, type Draft, type Field } from '@/lib/forms'
import { clone, getPath } from '@/lib/paths'
import { hashFor } from '@/lib/routing'
import type { ProfileView } from '@/lib/types'

const PROFILE_PATH = '/api/profile'
const CHAT_FORM_NAME = 'agent-chat'

function fieldFor(key: string): Field | null {
  try {
    return profileField(key)
  } catch {
    return null
  }
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

export function DraftsLink({ card }: { card: DraftsCard }) {
  return (
    <Button
      variant="outline"
      size="sm"
      className="self-start"
      render={<a href={draftsHref(card.setId)} />}
      nativeButton={false}
    >
      <ClipboardListIcon data-icon="inline-start" aria-hidden="true" />
      Review {plural(card.count, 'Draft', 'Drafts')}
    </Button>
  )
}

interface Loaded {
  view: ProfileView
  original: Draft
}

export function FieldRequest({ card, onSaved }: { card: FieldRequestCard; onSaved: () => void }) {
  const field = fieldFor(card.key)
  const known = field !== null
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (card.saved || !known) return
    let live = true
    fetchJSON<ProfileView>(PROFILE_PATH)
      .then((view) => {
        if (!live) return
        const original = clone(view.fields) as Draft
        setLoaded({ view, original })
        setDraft(clone(original))
      })
      .catch((caught: unknown) => live && setError(errorMessage(caught)))
    return () => {
      live = false
    }
  }, [card.saved, known])

  const headingId = `chat-field-${card.key.replace(/[^A-Za-z0-9]+/g, '-')}`

  if (card.saved) {
    return (
      <section aria-labelledby={headingId} className="flex items-center gap-2 self-start rounded-lg border px-3 py-2 text-sm">
        <CheckIcon className="size-4 text-primary" aria-hidden="true" />
        <span id={headingId}>{card.label} Saved</span>
      </section>
    )
  }

  const changes = loaded && draft ? changedFields(draft, loaded.original) : {}
  const dirty = Object.keys(changes).length > 0

  const save = async () => {
    if (!loaded || !dirty) return
    setSaving(true)
    setError(null)
    try {
      await putJSON(PROFILE_PATH, { fields: changes, revision: loaded.view.revision })
      onSaved()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-labelledby={headingId} className="flex w-full flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
      <h3 id={headingId} className="font-medium">Your Agent Needs: {card.label}</h3>
      <p className="text-muted-foreground">{card.reason}</p>
      {!field ? (
        <p className="text-muted-foreground">
          Fill this in on your <a className="underline underline-offset-4" href={hashFor({ view: 'profile', section: null })}>Profile</a>.
        </p>
      ) : !draft ? (
        !error && <LoaderCircleIcon className="size-4 text-muted-foreground motion-safe:animate-spin" aria-label="Loading" />
      ) : (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void save()
          }}
        >
          <FieldControl
            formName={CHAT_FORM_NAME}
            size="compact"
            field={field}
            value={getPath(draft, field.key)}
            onChange={(value) => setDraft(withField(draft, field, value))}
          />
          <Button type="submit" size="sm" className="self-start" disabled={!dirty || saving}>
            <SaveIcon data-icon="inline-start" aria-hidden="true" />
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </form>
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </section>
  )
}
