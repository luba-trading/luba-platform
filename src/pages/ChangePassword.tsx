import { useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Button, Paper, Stack, Typography } from '@mui/material'
import { useAuth } from '../auth/AuthProvider'
import NewPasswordForm from './NewPasswordForm'

/** For a signed-in person who wants a password of their own, or a new one. */
export default function ChangePassword() {
  const { profile, session } = useAuth()
  const [done, setDone] = useState(false)

  return (
    <Stack spacing={2} sx={{ maxWidth: 440 }}>
      <Typography variant="h2" component="h1">Change password</Typography>
      <Typography color="text.secondary">
        You can always sign in with a code sent to your email. A password is an extra way in, and it is yours
        alone: no admin can see or set it.
      </Typography>
      <Paper sx={{ p: 3 }}>
        {done ? (
          <Stack spacing={2}>
            <Alert severity="success">Your password has been changed. Other devices have been signed out.</Alert>
            <Button component={RouterLink} to="/">Back to Luba</Button>
          </Stack>
        ) : (
          <NewPasswordForm email={profile?.email ?? session?.user.email} onChanged={() => setDone(true)} />
        )}
      </Paper>
    </Stack>
  )
}
