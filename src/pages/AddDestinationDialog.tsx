import { useState } from 'react'
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import type { WithdrawalMethod } from '../lib/types'

// Mount only while open (see Wallet) so each save gets a fresh form and request id.
interface Props { cooldownHours: number; onClose: () => void; onDone: () => void }

export default function AddDestinationDialog({ cooldownHours, onClose, onDone }: Props) {
  const { profile } = useAuth()
  // One id per form: a double-click or retry can never save the destination twice.
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [method, setMethod] = useState<WithdrawalMethod>('mobile_money')
  const [network, setNetwork] = useState<'MTN' | 'AIRTEL'>('MTN')
  const [number, setNumber] = useState(profile?.phone ?? '')
  const [bankName, setBankName] = useState('')
  const [accountName, setAccountName] = useState(profile?.full_name ?? '')
  const [accountNumber, setAccountNumber] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const ready = method === 'mobile_money'
    ? /^(0|\+?256)7\d{8}$/.test(number.replace(/\s/g, ''))
    : bankName.trim() !== '' && accountName.trim() !== '' && accountNumber.trim() !== ''

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('add_payout_destination', {
      _client_request_id: clientRequestId, _method: method,
      ...(method === 'mobile_money'
        ? { _momo_network: network, _momo_number: number }
        : { _bank_name: bankName, _bank_account_name: accountName, _bank_account_number: accountNumber }),
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
    onClose()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Add a payout destination</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <ToggleButtonGroup exclusive fullWidth color="primary" value={method}
            onChange={(_, v: WithdrawalMethod | null) => v && setMethod(v)}>
            <ToggleButton value="mobile_money">Mobile Money</ToggleButton>
            <ToggleButton value="bank">Bank</ToggleButton>
          </ToggleButtonGroup>

          {method === 'mobile_money' ? (
            <Stack direction="row" spacing={1.5}>
              <TextField select label="Network" value={network} sx={{ minWidth: 120 }}
                onChange={(e) => setNetwork(e.target.value as 'MTN' | 'AIRTEL')}>
                <MenuItem value="MTN">MTN</MenuItem>
                <MenuItem value="AIRTEL">Airtel</MenuItem>
              </TextField>
              <TextField label="Mobile number" value={number} onChange={(e) => setNumber(e.target.value)}
                inputMode="tel" placeholder="0772 123456" fullWidth />
            </Stack>
          ) : (
            <Stack spacing={2}>
              <TextField label="Bank" value={bankName} onChange={(e) => setBankName(e.target.value)} />
              <TextField label="Account name" value={accountName} onChange={(e) => setAccountName(e.target.value)} />
              <TextField label="Account number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} inputMode="numeric" />
            </Stack>
          )}
          <Typography variant="body2" color="text.secondary">
            The account must be in your verified name{profile?.full_name ? `, ${profile.full_name}` : ''}, or withdrawals to it will be declined.
            {cooldownHours > 0
              ? ` For your safety, a new destination can be used for withdrawals ${cooldownHours === 1 ? '1 hour' : `${cooldownHours} hours`} after you save it.`
              : ''}
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Saving…' : 'Save destination'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
