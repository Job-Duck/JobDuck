import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ApiError, api } from '../api'
import { useSite } from '../site-context'
import { FormAlert, StopPage } from './stop-page'
import { TextField } from './text-field'

export function SignInForm({ onSignedIn }: { onSignedIn: () => void }) {
  const { site, reloadSite } = useSite()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      await api.signIn(site.id, email, password)
      reloadSite()
      onSignedIn()
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  return (
    <StopPage title={`Sign In To ${site.name}`} description="You need to sign in to continue.">
      <form className="space-y-4" onSubmit={submit} aria-label="Sign In">
        <TextField id="sign-in-email" label="Email" type="email" autoComplete="email" required value={email} onChange={setEmail} />
        <TextField
          id="sign-in-password" label="Password" type="password" autoComplete="current-password" required
          value={password} onChange={setPassword}
        />
        <FormAlert message={error} />
        <Button type="submit" disabled={busy}>Sign In</Button>
      </form>
    </StopPage>
  )
}
