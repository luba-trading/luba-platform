import { useState } from 'react'
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { formatUGX } from '../lib/format'
import type { WithdrawalMethod, WithdrawalSettings } from '../lib/types'

// Mount only while open (see Wallet) so each withdrawal gets a fresh form and request id.
interface Props { balance: number; settings: WithdrawalSettings; onClose: () => void; onDone: () => void }

export default function WithdrawDialog({ balance, settings, onClose, onDone }: Props) {
  const { profile } = useAuth()
  // One id per form: a double-click or retry can never create a second withdrawal.
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [method, setMethod] = useState<WithdrawalMethod>('mobile_money')
  const [amount, setAmount] = useState('')
  const [network, setNetwork] = useState<'MTN' | 'AIRTEL'>('MTN')
  const [number, setNumber] = useState(profile?.phone ?? '')
  const [bankName, setBankName] = useState('')
  const [accountName, setAccountName] = useState(profile?.full_name ?? '')
  const [accountNumber, setAccountNumber] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const fee = settings.withdrawal_fee_ugx
  const amountUgx = Number(amount.replace(/[,\s]/g, ''))
  const amountProblem = amount === '' ? null
    : !Number.isSafeInteger(amountUgx) || amountUgx <= 0 ? 'Enter a whole number of shillings.'
    : amountUgx < settings.withdrawal_min_ugx ? `The minimum is ${formatUGX(settings.withdrawal_min_ugx)}.`
    : amountUgx > settings.withdrawal_max_ugx ? `The maximum is ${formatUGX(settings.withdrawal_max_ugx)} per request.`
    : amountUgx + fee > balance ? 'More than your wallet balance.'
    : null
  const destinationReady = method === 'mobile_money'
    ? /^(0|\+?256)7\d{8}$/.test(number.replace(/\s/g, ''))
    : bankName.trim() !== '' && accountName.trim() !== '' && accountNumber.trim() !== ''
  const ready = amount !== '' && !amountProblem && destinationReady

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('request_withdrawal', {
      _client_request_id: clientRequestId, _amount_ugx: amountUgx, _method: method,
      ...(method === 'mobile_money'
        ? { _momo_network: network, _momo_number: number }
        : { _bank_name: bankName, _bank_account_name: accountName, _bank_account_number: accountNumber }),
    })
    setBusy(false)
    if (e) return setError(e.message)
    setDone(true)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Withdraw money</DialogTitle>
      <DialogContent>
        {done ? (
          <Alert severity="success" sx={{ mt: 1 }}>
            Your request for {formatUGX(amountUgx)} has been received. The money is set aside from your wallet
            and sent once our team approves it. If it is not approved, it comes back to your wallet.
          </Alert>
        ) : (
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Available: {formatUGX(balance)}{fee > 0 ? ` · fee ${formatUGX(fee)} per withdrawal` : ''}
            </Typography>
            <ToggleButtonGroup exclusive fullWidth color="primary" value={method}
              onChange={(_, v: WithdrawalMethod | null) => v && setMethod(v)}>
              <ToggleButton value="mobile_money">Mobile Money</ToggleButton>
              <ToggleButton value="bank">Bank</ToggleButton>
            </ToggleButtonGroup>

            <TextField label="Amount (UGX)" value={amount} onChange={(e) => setAmount(e.target.value)}
              inputMode="numeric" error={!!amountProblem}
              helperText={amountProblem ?? (fee > 0 && amount ? `${formatUGX(amountUgx + fee)} will leave your wallet.` : ' ')} />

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
              The account must be in your verified name{profile?.full_name ? `, ${profile.full_name}` : ''}, or the request will be declined.
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{done ? 'Close' : 'Cancel'}</Button>
        {!done && (
          <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
            {busy ? 'Submitting…' : 'Request withdrawal'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
