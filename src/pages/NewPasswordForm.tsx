import { useState } from 'react'
import { Alert, Button, Stack, TextField } from '@mui/material'
import { supabase } from '../lib/supabase'
import { passwordProblem } from '../lib/passwordRules'

interface Props {
  email?: string | null
  onChanged: () => void
}

/**
 * Sets the signed-in person's password. Used after a reset link and from "Change password".
 * Other devices are signed out afterwards: someone who knew the old password, or held an old
 * session, should not still be in once the password has been changed.
 */
export default function NewPasswordForm({ email, onChanged }: Props) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const problem = password === '' ? null : passwordProblem(password, email)
  const mismatch = confirm !== '' && confirm !== password
  const ready = password !== '' && !problem && password === confirm

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.auth.updateUser({ password })
    if (e) {
      setBusy(false)
      return setError(e.message)
    }
    // Best effort: the password is already changed, so a failure here is not worth reporting as one.
    await supabase.auth.signOut({ scope: 'others' })
    setBusy(false)
    onChanged()
  }

  return (
    <Stack spacing={2}>
      <TextField label="New password" type="password" autoComplete="new-password" value={password}
        onChange={(e) => setPassword(e.target.value)} autoFocus
        error={!!problem} helperText={problem ?? 'At least 12 characters.'} />
      <TextField label="Confirm new password" type="password" autoComplete="new-password" value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        error={mismatch} helperText={mismatch ? 'The two passwords do not match.' : ' '} />
      {error && <Alert severity="error">{error}</Alert>}
      <Button variant="contained" size="large" onClick={() => void submit()} disabled={busy || !ready}>
        {busy ? 'Saving…' : 'Save new password'}
      </Button>
    </Stack>
  )
}
