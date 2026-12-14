import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import type { FarmerTotal } from './types'

export default function RecordAdvanceDialog({ farmers, onClose, onDone }: {
  farmers: FarmerTotal[]
  onClose: () => void
  onDone: () => void
}) {
  const [farmerId, setFarmerId] = useState(farmers[0]?.farmer_id ?? '')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<'mobile_money' | 'bank'>('mobile_money')
  const [network, setNetwork] = useState<'MTN' | 'AIRTEL'>('MTN')
  const [number, setNumber] = useState('')
  const [bankName, setBankName] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const ugx = Number(amount)
    if (!farmerId) { setError('Choose a farmer.'); return }
    if (!Number.isFinite(ugx) || ugx <= 0) { setError('Enter a valid amount.'); return }
    if (!reference.trim()) { setError('Enter the payment reference.'); return }
    if (method === 'mobile_money' && (!network || !number.trim())) { setError('Mobile money network and number are required.'); return }
    if (method === 'bank' && (!bankName.trim() || !accountNumber.trim())) { setError('Bank name and account number are required.'); return }
    setBusy(true); setError(null)
    const { data: farmerRows } = await supabase.from('farmers').select('hub_id').eq('id', farmerId).maybeSingle()
    const hubId = (farmerRows as { hub_id: string | null } | null)?.hub_id
    if (!hubId) { setBusy(false); setError('Farmer hub not found.'); return }
    const { error: e } = await supabase.rpc('request_consignment_advance', {
      _farmer_id: farmerId,
      _hub_id: hubId,
      _amount_ugx: Math.round(ugx),
      _lot_id: null,
      _due_date: null,
      _method: method,
      _momo_network: method === 'mobile_money' ? network : null,
      _momo_number: method === 'mobile_money' ? number.trim() : null,
      _bank_name: method === 'bank' ? bankName.trim() : null,
      _bank_account_number: method === 'bank' ? accountNumber.trim() : null,
      _reference: reference.trim(),
      _note: note.trim() || null,
    })
    setBusy(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Request consignment advance</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="info">
            An advance is cash paid to the farmer before sale. This creates a request — a different admin must approve it before money moves and the obligation is recorded.
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField select label="Farmer" value={farmerId} onChange={(e) => setFarmerId(e.target.value)} fullWidth>
            {farmers.map((f) => <MenuItem key={f.farmer_id} value={f.farmer_id}>{f.farmer_name}</MenuItem>)}
          </TextField>
          <TextField label="Amount (UGX)" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} fullWidth />
          <TextField select label="Method" value={method} onChange={(e) => setMethod(e.target.value as 'mobile_money' | 'bank')} fullWidth>
            <MenuItem value="mobile_money">Mobile money</MenuItem>
            <MenuItem value="bank">Bank</MenuItem>
          </TextField>
          {method === 'mobile_money' ? (
            <>
              <TextField select label="Network" value={network} onChange={(e) => setNetwork(e.target.value as 'MTN' | 'AIRTEL')} fullWidth>
                <MenuItem value="MTN">MTN</MenuItem>
                <MenuItem value="AIRTEL">Airtel</MenuItem>
              </TextField>
              <TextField label="Mobile number" value={number} onChange={(e) => setNumber(e.target.value)} fullWidth />
            </>
          ) : (
            <>
              <TextField label="Bank name" value={bankName} onChange={(e) => setBankName(e.target.value)} fullWidth />
              <TextField label="Account number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} fullWidth />
            </>
          )}
          <TextField label="Payment reference" value={reference} onChange={(e) => setReference(e.target.value)} fullWidth required />
          <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy}>{busy ? 'Saving…' : 'Submit request'}</Button>
      </DialogActions>
    </Dialog>
  )
}
