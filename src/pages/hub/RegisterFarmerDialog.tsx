import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from '@mui/material'
import { supabase } from '../../lib/supabase'
import type { Hub } from '../../lib/types'

// Mount only while open so every registration gets a fresh form and request id.
interface Props { hub: Hub; onClose: () => void; onRegistered?: (farmerId: string) => void }

export default function RegisterFarmerDialog({ hub, onClose, onRegistered }: Props) {
  // One id per form: a double tap or retry returns the same farmer instead of registering twice.
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [village, setVillage] = useState('')
  const [district, setDistrict] = useState(hub.district ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [registered, setRegistered] = useState<string | null>(null)

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { data, error: e } = await supabase.rpc('register_farmer', {
      _client_request_id: clientRequestId, _hub_id: hub.id, _full_name: name,
      _phone: phone.trim() || null, _village: village.trim() || null, _district: district.trim() || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    setRegistered(name.trim())
    onRegistered?.(data as string)
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Register a farmer at {hub.name}</DialogTitle>
      <DialogContent>
        {registered ? (
          <Alert severity="success" sx={{ mt: 1 }}>{registered} is registered and can now be named on deliveries.</Alert>
        ) : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField label="Full name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
            <TextField label="Mobile number (optional)" value={phone} onChange={(e) => setPhone(e.target.value)}
              inputMode="tel" helperText="For example 0772 123456. A number can belong to only one farmer." />
            <TextField label="Village (optional)" value={village} onChange={(e) => setVillage(e.target.value)} />
            <TextField label="District (optional)" value={district} onChange={(e) => setDistrict(e.target.value)} />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{registered ? 'Close' : 'Cancel'}</Button>
        {!registered && (
          <Button variant="contained" onClick={() => void submit()} disabled={busy || name.trim() === ''}>
            {busy ? 'Registering…' : 'Register'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
