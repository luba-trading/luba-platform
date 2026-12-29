import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import type { FarmerTotal } from './types'

export default function RecordAdjustmentDialog({ farmers, onClose, onDone }: {
  farmers: FarmerTotal[]
  onClose: () => void
  onDone: () => void
}) {
  const [farmerId, setFarmerId] = useState(farmers[0]?.farmer_id ?? '')
  const [kind, setKind] = useState<'commission'|'handling_fee'|'quality_discount'|'other_deduction'|'other_credit'>('commission')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [reference, setReference] = useState('')
  const [requestId] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const amountUgx = Number(String(amount).replace(/[,\s]/g, ''))
  const ready = farmerId && Number.isInteger(amountUgx) && amountUgx > 0 && description.trim() !== ''

  const submit = async () => {
    if (!ready) return
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('request_farmer_adjustment', {
      _client_request_id: requestId,
      _farmer_id: farmerId,
      _kind: kind,
      _amount_ugx: amountUgx,
      _description: description.trim(),
      _reference: reference.trim() || null,
    })
    setBusy(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Record settlement adjustment</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="info">
            Deductions reduce the farmer payable balance (commission/fees/discounts). Credits increase it. A different admin must approve before it is posted.
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField select label="Farmer" value={farmerId} onChange={(e) => setFarmerId(e.target.value)} fullWidth>
            {farmers.map((f) => <MenuItem key={f.farmer_id} value={f.farmer_id}>{f.farmer_name}</MenuItem>)}
          </TextField>
          <TextField select label="Type" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} fullWidth>
            <MenuItem value="commission">Commission (deduction)</MenuItem>
            <MenuItem value="handling_fee">Handling fee (deduction)</MenuItem>
            <MenuItem value="quality_discount">Quality discount (deduction)</MenuItem>
            <MenuItem value="other_deduction">Other deduction</MenuItem>
            <MenuItem value="other_credit">Other credit (adds to farmer)</MenuItem>
          </TextField>
          <TextField label="Amount (UGX)" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" fullWidth />
          <TextField label="Description" value={description} onChange={(e) => setDescription(e.target.value)} fullWidth required />
          <TextField label="Reference (optional)" value={reference} onChange={(e) => setReference(e.target.value)} fullWidth />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>{busy ? 'Saving…' : 'Send for approval'}</Button>
      </DialogActions>
    </Dialog>
  )
}
