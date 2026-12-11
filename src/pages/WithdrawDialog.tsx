import { useState } from 'react'
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack,
  TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { formatUGX, withdrawalDestination } from '../lib/format'
import type { PayoutDestination, WithdrawalSettings } from '../lib/types'

const dateTime = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium', timeStyle: 'short' })

// Mount only while open (see Wallet) so each withdrawal gets a fresh form and request id.
interface Props {
  balance: number
  settings: WithdrawalSettings
  destinations: PayoutDestination[]
  onAddDestination: () => void
  onClose: () => void
  onDone: () => void
}

export default function WithdrawDialog({ balance, settings, destinations, onAddDestination, onClose, onDone }: Props) {
  // One id per form: a double-click or retry can never create a second withdrawal.
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [amount, setAmount] = useState('')
  const [destinationId, setDestinationId] = useState(() => {
    const first = destinations.find((d) => new Date(d.usable_from) <= new Date())
    return first?.id ?? ''
  })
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
  const ready = amount !== '' && !amountProblem && destinationId !== ''
  const waiting = (d: PayoutDestination) => new Date(d.usable_from) > new Date()

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('request_withdrawal', {
      _client_request_id: clientRequestId, _amount_ugx: amountUgx, _destination_id: destinationId,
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

            <TextField label="Amount (UGX)" value={amount} onChange={(e) => setAmount(e.target.value)}
              inputMode="numeric" error={!!amountProblem}
              helperText={amountProblem ?? (fee > 0 && amount ? `${formatUGX(amountUgx + fee)} will leave your wallet.` : ' ')} />

            {destinations.length === 0 ? (
              <Alert severity="info" action={<Button color="inherit" size="small" onClick={onAddDestination}>Add one</Button>}>
                Add a payout destination first. Withdrawals are paid only to a Mobile Money number or bank account you have saved.
              </Alert>
            ) : (
              <Stack spacing={1}>
                <TextField select label="Pay out to" value={destinationId}
                  onChange={(e) => setDestinationId(e.target.value)}>
                  {destinations.map((d) => (
                    <MenuItem key={d.id} value={d.id} disabled={waiting(d)}>
                      {withdrawalDestination(d)}{waiting(d) ? ` (available ${dateTime.format(new Date(d.usable_from))})` : ''}
                    </MenuItem>
                  ))}
                </TextField>
                <Button size="small" sx={{ alignSelf: 'flex-start', ml: -1 }} onClick={onAddDestination}>
                  Add another destination
                </Button>
              </Stack>
            )}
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
