import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { formatUGX, parseAmount } from '../../../lib/format'
import type { FarmerTotal } from './types'

/** Asking for one farmer's money to go out. The amount is capped at what is owed. */
export default function RequestDialog({ farmer: f, onClose, onDone }: { farmer: FarmerTotal; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(f.account_balance))
  const [method, setMethod] = useState<'mobile_money' | 'bank'>('mobile_money')
  const [network, setNetwork] = useState<'MTN' | 'AIRTEL'>('MTN')
  const [number, setNumber] = useState(f.phone ?? '')
  const [bankName, setBankName] = useState('')
  const [accountName, setAccountName] = useState(f.farmer_name)
  const [accountNumber, setAccountNumber] = useState('')
  const [note, setNote] = useState('')
  // One id per form, so a retry after a lost reply is recognised as the same request.
  const [requestId] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const value = parseAmount(amount)
  const tooMuch = value !== null && value > f.account_balance
  const detailsMissing = method === 'mobile_money'
    ? number.trim() === ''
    : bankName.trim() === '' || accountName.trim() === '' || accountNumber.trim() === ''
  const ready = value !== null && value > 0 && !tooMuch && !detailsMissing

  const submit = async () => {
    if (value === null) return
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('request_farmer_payout', {
      _client_request_id: requestId,
      _farmer_id: f.farmer_id,
      _amount_ugx: value,
      _method: method,
      _momo_network: method === 'mobile_money' ? network : null,
      _momo_number: method === 'mobile_money' ? number.trim() : null,
      _bank_name: method === 'bank' ? bankName.trim() : null,
      _bank_account_name: method === 'bank' ? accountName.trim() : null,
      _bank_account_number: method === 'bank' ? accountNumber.trim() : null,
      _note: note.trim() || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Pay {f.farmer_name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <Alert severity="info">
            {formatUGX(f.account_balance)} is owed for produce already bought out of consignment.
            Another admin has to approve before money leaves.
          </Alert>
          <TextField
            label="Amount (UGX)" value={amount} onChange={(e) => setAmount(e.target.value)}
            inputMode="numeric" autoFocus required
            error={tooMuch || (value === null && amount.trim() !== '')}
            helperText={
              tooMuch ? `That is more than the ${formatUGX(f.account_balance)} owed.`
                : value === null && amount.trim() !== '' ? 'Whole shillings only.'
                : `Up to ${formatUGX(f.account_balance)}`
            }
          />
          <TextField select label="Send by" value={method} onChange={(e) => setMethod(e.target.value as 'mobile_money' | 'bank')}>
            <MenuItem value="mobile_money">Mobile Money</MenuItem>
            <MenuItem value="bank">Bank transfer</MenuItem>
          </TextField>
          {method === 'mobile_money' ? (
            <>
              <TextField select label="Network" value={network} onChange={(e) => setNetwork(e.target.value as 'MTN' | 'AIRTEL')}>
                <MenuItem value="MTN">MTN</MenuItem>
                <MenuItem value="AIRTEL">Airtel</MenuItem>
              </TextField>
              <TextField label="Mobile Money number" value={number} onChange={(e) => setNumber(e.target.value)}
                inputMode="tel" required helperText="Check this with the farmer before sending." />
            </>
          ) : (
            <>
              <TextField label="Bank" value={bankName} onChange={(e) => setBankName(e.target.value)} required />
              <TextField label="Account name" value={accountName} onChange={(e) => setAccountName(e.target.value)} required />
              <TextField label="Account number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} required />
            </>
          )}
          <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)}
            multiline minRows={2} helperText="Why this amount — the farmer sees it." />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Requesting…' : 'Request payout'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
