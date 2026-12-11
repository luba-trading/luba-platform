import { useState } from 'react'
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { formatKg, parseKgToGrams } from '../lib/format'

// Mount only while open (see Dashboard) so each request gets a fresh form and request id.
interface Props {
  hubId: string
  hubName: string
  commodityId: string
  commodityName: string
  maxGrams: number
  onClose: () => void
  onDone: () => void
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Kampala' })

export default function CollectDialog({ hubId, hubName, commodityId, commodityName, maxGrams, onClose, onDone }: Props) {
  const { profile } = useAuth()
  // One id per form: a double tap or retry never reserves stock twice.
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [kg, setKg] = useState('')
  const [collector, setCollector] = useState(profile?.full_name ?? '')
  const [phone, setPhone] = useState(profile?.phone ?? '')
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const grams = kg.trim() === '' ? null : parseKgToGrams(kg)
  const problem = kg.trim() === '' ? null
    : grams === null || grams <= 0 ? 'Enter a quantity in kg.'
    : grams > maxGrams ? `You have ${formatKg(maxGrams)} available here.`
    : null
  const ready = grams !== null && !problem && collector.trim() !== ''

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('request_collection', {
      _client_request_id: clientRequestId, _hub_id: hubId, _commodity_id: commodityId, _grams: grams,
      _collector_name: collector.trim(), _collector_phone: phone.trim() || null, _preferred_date: date || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    setDone(true)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Collect {commodityName} from {hubName}</DialogTitle>
      <DialogContent>
        {done ? (
          <Alert severity="success" sx={{ mt: 1 }}>
            {formatKg(grams)} is set aside for you. Once our team approves the request, your collection code
            appears on your home screen. The person collecting must give that code at the hub.
          </Alert>
        ) : (
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Available to collect: {formatKg(maxGrams)}. Reserved produce can’t be sold until it is collected or the request is cancelled.
            </Typography>
            <TextField label="Quantity (kg)" value={kg} onChange={(e) => setKg(e.target.value)}
              inputMode="decimal" error={!!problem} helperText={problem ?? ' '} autoFocus />
            <TextField label="Who will collect" value={collector} onChange={(e) => setCollector(e.target.value)}
              helperText="Their ID will be checked at the hub." />
            <TextField label="Their phone (optional)" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
            <TextField label="Preferred date (optional)" type="date" value={date} onChange={(e) => setDate(e.target.value)}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: today() } }} />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{done ? 'Close' : 'Cancel'}</Button>
        {!done && (
          <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
            {busy ? 'Requesting…' : 'Request collection'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
