import { useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, Chip, Divider, Paper, Stack, TextField, Typography } from '@mui/material'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../lib/supabase'
import { displayPhone, normalisePhone } from '../lib/phone'
import type { KycStatus } from '../lib/types'

const kyc: Record<KycStatus, { label: string; color: 'success' | 'warning' | 'default' | 'error' }> = {
  approved: { label: 'Verified', color: 'success' },
  pending: { label: 'Under review', color: 'warning' },
  not_submitted: { label: 'Not verified yet', color: 'default' },
  rejected: { label: 'Needs attention', color: 'error' },
}

/**
 * An investor's own details. The phone number can be changed here with no approval, because it is
 * theirs; the name is set by identity verification and matches their documents, and the email is
 * how they sign in, so both are shown and not edited.
 */
export default function Account() {
  const { profile, refreshProfile } = useAuth()
  const [editing, setEditing] = useState(false)
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ hadNumber: boolean } | null>(null)

  const typed = normalisePhone(phone)
  const invalid = phone !== '' && typed === null
  const unchanged = typed !== null && typed === profile?.phone

  const save = async () => {
    if (!typed) return
    setBusy(true)
    setError(null)
    const hadNumber = !!profile?.phone
    const { error: e } = await supabase.rpc('update_my_phone', { _phone: phone })
    if (e) {
      setBusy(false)
      return setError(e.message)
    }
    await refreshProfile()
    setBusy(false)
    setSaved({ hadNumber })
    setEditing(false)
    setPhone('')
  }

  if (!profile) return null
  const status = kyc[profile.kyc_status]

  return (
    <Stack spacing={2.5} sx={{ maxWidth: 560 }}>
      <Typography variant="h2" component="h1">Account</Typography>

      {saved && (
        <Alert severity="success" onClose={() => setSaved(null)}>
          Your phone number has been changed.
          {saved.hadNumber ? ' We have texted your old number and emailed you, so you can tell if this was not you.' : ' We have emailed you a confirmation.'}
        </Alert>
      )}

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Your details</Typography>
        <Paper>
          <Row label="Name" value={profile.full_name || 'Added when you verify your identity'}
            note={profile.full_name ? 'Set when you verify your identity, and matches your documents.' : undefined} />
          <Divider />
          <Row label="Email" value={profile.email ?? ''} note="This is how you sign in." />
          <Divider />
          <Box sx={{ p: 2 }}>
            <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" color="text.secondary">Phone number</Typography>
                <Typography sx={{ fontWeight: 600 }}>{profile.phone ? displayPhone(profile.phone) : 'Not added yet'}</Typography>
              </Box>
              {!editing && (
                <Button onClick={() => { setSaved(null); setEditing(true) }}>
                  {profile.phone ? 'Change' : 'Add'}
                </Button>
              )}
            </Stack>
            {editing && (
              <Stack spacing={2} sx={{ mt: 2 }}>
                <TextField label="New phone number" value={phone} onChange={(e) => setPhone(e.target.value)}
                  inputMode="tel" autoFocus placeholder="0772 123 456"
                  error={invalid || unchanged}
                  helperText={invalid ? 'Enter a number like 0772 123 456, or with its country code for another country.'
                    : unchanged ? 'That is already your number.'
                    : 'We use it for text messages about your account. Your payout destinations are separate and are not changed.'} />
                {error && <Alert severity="error">{error}</Alert>}
                <Stack direction="row" spacing={1}>
                  <Button variant="contained" onClick={() => void save()} disabled={busy || !typed || unchanged}>
                    {busy ? 'Saving…' : 'Save phone number'}
                  </Button>
                  <Button onClick={() => { setEditing(false); setPhone(''); setError(null) }} disabled={busy}>Cancel</Button>
                </Stack>
                {profile.phone && (
                  <Typography variant="body2" color="text.secondary">
                    When you save, we text your old number and email you that it was changed, so you can tell if
                    someone else did it.
                  </Typography>
                )}
              </Stack>
            )}
          </Box>
        </Paper>
      </section>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Verification</Typography>
        <Paper sx={{ p: 2 }}>
          <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
            <Chip label={status.label} color={status.color} />
            <Box sx={{ flex: 1 }} />
            {profile.kyc_status !== 'approved' && profile.kyc_status !== 'pending' && (
              <Button component={RouterLink} to="/kyc">
                {profile.kyc_status === 'rejected' ? 'Submit again' : 'Verify now'}
              </Button>
            )}
          </Stack>
        </Paper>
      </section>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Messages</Typography>
        <Paper sx={{ p: 2 }}>
          <Stack direction="row" sx={{ alignItems: 'center' }}>
            <Typography sx={{ flex: 1 }}>Choose which price alerts you get</Typography>
            <Button component={RouterLink} to="/notifications">Notification settings</Button>
          </Stack>
        </Paper>
      </section>
    </Stack>
  )
}

function Row({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <Box sx={{ p: 2 }}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{value}</Typography>
      {note && <Typography variant="body2" color="text.secondary">{note}</Typography>}
    </Box>
  )
}
