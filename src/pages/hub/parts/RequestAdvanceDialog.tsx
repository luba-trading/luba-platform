import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { formatKg } from '../../../lib/format'
import type { Hub as HubRow, HubPayable } from '../../../lib/types'

export function RequestAdvanceDialog({
  hub,
  farmers,
  lots,
  onClose,
  onDone,
}: {
  hub: HubRow
  farmers: { farmer_id: string; farmer_name: string; phone: string | null }[]
  lots: HubPayable[]
  onClose: () => void
  onDone: () => void
}) {
  const [farmerId, setFarmerId] = useState(farmers[0]?.farmer_id ?? '')
  const farmerLots = lots.filter((l) => l.farmer_id === farmerId)
  const [lotId, setLotId] = useState('')
  const [amount, setAmount] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [method, setMethod] = useState<'mobile_money' | 'bank'>('mobile_money')
  const [network, setNetwork] = useState<'MTN' | 'AIRTEL'>('MTN')
  // Start with the first farmer's phone, which is who is selected on open.
  const [number, setNumber] = useState(farmers[0]?.phone ?? '')
  const [bankName, setBankName] = useState('')
  const [bankAccountNumber, setBankAccountNumber] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // When farmer changes, reset lot and prefill phone.
  const selectFarmer = (id: string) => {
    setFarmerId(id)
    setLotId('')
    const f = farmers.find((x) => x.farmer_id === id)
    if (f?.phone) setNumber(f.phone)
  }

  const value = Number(amount.replace(/[,\s]/g, ''))
  const amountOk = Number.isInteger(value) && value > 0
  const detailsMissing = method === 'mobile_money'
    ? number.trim() === ''
    : bankName.trim() === '' || bankAccountNumber.trim() === ''
  const ready = Boolean(farmerId) && amountOk && !detailsMissing && reference.trim() !== ''

  const submit = async () => {
    if (!ready) return
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('request_consignment_advance', {
      _farmer_id: farmerId,
      _hub_id: hub.id,
      _amount_ugx: value,
      _lot_id: lotId || null,
      _due_date: dueDate || null,
      _method: method,
      _momo_network: method === 'mobile_money' ? network : null,
      _momo_number: method === 'mobile_money' ? number.trim() : null,
      _bank_name: method === 'bank' ? bankName.trim() : null,
      _bank_account_number: method === 'bank' ? bankAccountNumber.trim() : null,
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
          {error && <Alert severity="error">{error}</Alert>}
          {farmers.length === 0 ? (
            <Alert severity="info">No farmers with consignment stock at this hub yet.</Alert>
          ) : (
            <>
              <TextField select label="Farmer" value={farmerId} onChange={(e) => selectFarmer(e.target.value)} fullWidth>
                {farmers.map((f) => (
                  <MenuItem key={f.farmer_id} value={f.farmer_id}>
                    {f.farmer_name}{f.phone ? ` (${f.phone})` : ''}
                  </MenuItem>
                ))}
              </TextField>
              <TextField select label="Consignment lot (optional)" value={lotId} onChange={(e) => setLotId(e.target.value)} fullWidth>
                <MenuItem value="">No specific lot</MenuItem>
                {farmerLots.map((l) => (
                  <MenuItem key={l.lot_id} value={l.lot_id}>
                    {l.lot_code} · {l.commodity} · {formatKg(l.held_grams)} held
                  </MenuItem>
                ))}
              </TextField>
              <TextField label="Advance amount (UGX)" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" fullWidth />
              <TextField label="Due date (optional)" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
              <TextField select label="Payment method" value={method} onChange={(e) => setMethod(e.target.value as 'mobile_money' | 'bank')} fullWidth>
                <MenuItem value="mobile_money">Mobile money</MenuItem>
                <MenuItem value="bank">Bank</MenuItem>
              </TextField>
              {method === 'mobile_money' ? (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField select label="Network" value={network} onChange={(e) => setNetwork(e.target.value as 'MTN' | 'AIRTEL')} sx={{ minWidth: 160 }}>
                    <MenuItem value="MTN">MTN</MenuItem>
                    <MenuItem value="AIRTEL">Airtel</MenuItem>
                  </TextField>
                  <TextField label="Mobile money number" value={number} onChange={(e) => setNumber(e.target.value)} fullWidth />
                </Stack>
              ) : (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField label="Bank name" value={bankName} onChange={(e) => setBankName(e.target.value)} fullWidth />
                  <TextField label="Account number" value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} fullWidth />
                </Stack>
              )}
              <TextField label="Payment reference" value={reference} onChange={(e) => setReference(e.target.value)} fullWidth helperText="Required. Used for reconciliation and the approval record." />
              <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} />
              <Typography variant="body2" color="text.secondary">
                This records an advance request only. A different admin must approve it before any money is paid out.
              </Typography>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Submitting…' : 'Submit request'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
