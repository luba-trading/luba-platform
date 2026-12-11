import { useState } from 'react'
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { formatKg } from '../../lib/format'
import type { HubCollection } from '../../lib/types'

interface Props { collection: HubCollection; commodityName: string; onClose: () => void; onDone: () => void }

// Mounted only while open (see Hub).
export default function ReleaseDialog({ collection: c, commodityName, onClose, onDone }: Props) {
  const [code, setCode] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [released, setReleased] = useState(false)

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { data, error: e } = await supabase.rpc('release_collection', {
      _request_id: c.id, _code: code.trim(), _note: note.trim() || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    if (data === 'released') {
      setReleased(true)
      onDone()
    } else if (data === 'locked') {
      setError('Too many wrong codes. This collection is on hold until an admin checks it. Do not release the produce.')
      onDone()
    } else {
      setError('That code is wrong. Ask the collector to check the code on the investor’s phone.')
    }
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Release {formatKg(c.grams)} {commodityName}</DialogTitle>
      <DialogContent>
        {released ? (
          <Alert severity="success" sx={{ mt: 1 }}>Released to {c.collector_name}. The stock has left this hub’s records.</Alert>
        ) : (
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            <Typography variant="body2">
              Check that the person in front of you is <b>{c.collector_name}</b> (ID), and weigh out {formatKg(c.grams)}
              {c.lot_codes ? ` from ${c.lot_codes}` : ''}.
            </Typography>
            <TextField label="Collection code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric" autoFocus slotProps={{ htmlInput: { style: { letterSpacing: '0.3em', fontSize: '1.3rem' } } }} />
            <TextField label="Note (optional, e.g. ID number checked)" value={note} onChange={(e) => setNote(e.target.value)} />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{released ? 'Close' : 'Cancel'}</Button>
        {!released && (
          <Button variant="contained" onClick={() => void submit()} disabled={busy || code.length !== 6}>
            {busy ? 'Checking…' : 'Release'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
