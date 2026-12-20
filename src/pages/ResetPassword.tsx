import { useEffect, useState } from 'react'
import { Link as RouterLink, useNavigate } from 'react-router-dom'
import { Alert, Box, Button, CircularProgress, Paper, Stack, Typography } from '@mui/material'
import { useAuth } from '../auth/AuthProvider'
import { markActive } from '../auth/idle'
import NewPasswordForm from './NewPasswordForm'

/**
 * Where the link in a "reset your password" email lands. Opening the link signs the person in
 * with a short-lived recovery session, which is what lets them choose a new password without the
 * old one. Without that session (an expired or already-used link, or the address typed by hand)
 * there is nothing to change, so the page says so instead of showing a form that cannot work.
 */
export default function ResetPassword() {
  const { session, loading, profile } = useAuth()
  const navigate = useNavigate()
  const [done, setDone] = useState(false)

  // The recovery session is new, so stamp activity now: an old time left from an earlier session
  // would read as hours of idleness and sign it out before a password could be chosen.
  useEffect(() => { markActive() }, [])

  return (
    <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Paper sx={{ p: { xs: 3, sm: 4 }, width: '100%', maxWidth: 400 }}>
        <Stack spacing={2.5}>
          <Typography variant="h1">Luba</Typography>
          {loading ? (
            <Box sx={{ display: 'grid', placeItems: 'center', py: 3 }}><CircularProgress /></Box>
          ) : done ? (
            <>
              <Alert severity="success">Your password has been changed. Other devices have been signed out.</Alert>
              <Button variant="contained" size="large" onClick={() => navigate('/', { replace: true })}>Continue</Button>
            </>
          ) : session ? (
            <>
              <Typography variant="h2" component="h2">Choose a new password</Typography>
              <NewPasswordForm email={profile?.email ?? session.user.email} onChanged={() => setDone(true)} />
            </>
          ) : (
            <>
              <Alert severity="warning">
                This link has expired or has already been used. Request a new one from the sign-in page.
              </Alert>
              <Button variant="contained" component={RouterLink} to="/sign-in">Back to sign in</Button>
            </>
          )}
        </Stack>
      </Paper>
    </Box>
  )
}
