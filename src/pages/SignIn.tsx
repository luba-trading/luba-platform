import { useEffect, useState } from 'react'
import { Link as RouterLink, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Alert, Box, Button, Link, Paper, Stack, TextField, Typography } from '@mui/material'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { IDLE_MINUTES, markActive, takeIdleSignOutFlag } from '../auth/idle'

export default function SignIn() {
  const { session } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/'
  const isRegister = location.pathname === '/register'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [mode, setMode] = useState<'otp' | 'password'>('otp')
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [idleSignedOut] = useState(takeIdleSignOutFlag)
  const [search] = useSearchParams()
  const refCode = (search.get('ref') ?? '').trim().toUpperCase()

  useEffect(() => {
    if (refCode) localStorage.setItem('luba_referral_code', refCode)
  }, [refCode])

  if (session) return <Navigate to={from} replace />

  const sendCode = async () => {
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { shouldCreateUser: true },
    })
    setBusy(false)
    if (error) setError(error.message)
    else setStep('code')
  }

  const verify = async () => {
    setBusy(true)
    setError(null)
    // Stamp activity before verifying, not after. The new session exists the moment
    // verifyOtp emits SIGNED_IN, which is before it returns, and the inactivity check
    // starts then. A leftover time from an earlier session would otherwise read as
    // hours of idleness and sign this one out straight away.
    markActive()
    const { error } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: code.trim(),
      type: 'email',
    })
    setBusy(false)
    if (error) setError('That code is wrong or has expired. Check the latest email, or send a new code.')
    else {
      markActive()
      navigate(from, { replace: true })
    }
  }

  const sendReset = async () => {
    setBusy(true)
    setError(null)
    setNotice(null)
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: `${window.location.origin}/reset-password`,
    })
    setBusy(false)
    // The same words whether or not the address has an account, so this cannot be used to find
    // out who does. Only a rate limit is worth telling the person about.
    if (error && /rate|seconds|too many/i.test(error.message)) return setError(error.message)
    setNotice('If that address has an account, we have sent a link to choose a new password. It works once and expires soon.')
  }

  const signInWithPassword = async () => {
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    })
    setBusy(false)
    if (error) setError('Incorrect email or password.')
    else {
      markActive()
      navigate(from, { replace: true })
    }
  }

  return (
    <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Paper sx={{ p: { xs: 3, sm: 4 }, width: '100%', maxWidth: 400 }}>
        <Stack spacing={2.5}>
          <div>
            <Link component={RouterLink} to="/" underline="hover" variant="body2" sx={{ display: 'inline-block', mb: 1.5 }}>
              ← Back to home
            </Link>
            <Typography variant="h1">Luba</Typography>
            <Typography color="text.secondary">
              {isRegister ? 'Create your Luba account to access the marketplace.' : 'Buy, store and sell real farm produce.'}
            </Typography>
            {isRegister && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Verify your identity after signing up to unlock trading.
              </Typography>
            )}
            {refCode && isRegister && (
              <Alert severity="success">Referral code <strong>{refCode}</strong> will be linked to your account after you sign in.</Alert>
            )}
          </div>

          {idleSignedOut && !error && (
            <Alert severity="info">
              You were signed out after {IDLE_MINUTES} minutes without activity. Sign in again to continue.
            </Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          {notice && <Alert severity="success">{notice}</Alert>}

          {mode === 'password' ? (
            <>
              <TextField
                label="Email address"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoFocus
              />
              <TextField
                label="Password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <Button variant="contained" size="large" disabled={busy || !email.includes('@') || password.length === 0} onClick={signInWithPassword}>
                Sign in
              </Button>
              <Button onClick={() => void sendReset()} disabled={busy || !email.includes('@')}>
                Forgot password?
              </Button>
              <Button onClick={() => { setMode('otp'); setPassword(''); setError(null); setNotice(null) }} disabled={busy}>
                Use email code instead
              </Button>
            </>
          ) : step === 'email' ? (
            <>
              <TextField
                label="Email address"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoFocus
              />
              <Button variant="contained" size="large" disabled={busy || !email.includes('@')} onClick={sendCode}>
                {isRegister ? 'Create account' : 'Send sign-in code'}
              </Button>
              {!isRegister && (
                <Button onClick={() => { setMode('password'); setError(null) }} disabled={busy}>
                  Staff sign-in with password
                </Button>
              )}
            </>
          ) : (
            <>
              <Typography>
                We sent a 6-digit code to <strong>{email}</strong>.
              </Typography>
              <TextField
                label="Sign-in code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                autoFocus
              />
              <Button variant="contained" size="large" disabled={busy || code.length !== 6} onClick={verify}>
                Sign in
              </Button>
              <Button onClick={() => { setStep('email'); setCode('') }} disabled={busy}>
                Use a different email
              </Button>
            </>
          )}
        </Stack>
      </Paper>
    </Box>
  )
}
