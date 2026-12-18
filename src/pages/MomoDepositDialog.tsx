import { useEffect, useState } from 'react'
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  LinearProgress, MenuItem, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { dateTime, formatMsisdn, formatUGX, parseAmount } from '../lib/format'
import { momoPayTo } from '../lib/depositInstructions'
import type { MomoDeposit, MomoDepositSettings } from '../lib/types'

/** "0772 123 456", "+256 772 123 456" and "256772123456" are all fine; the server stores 2567… */
const NUMBER_SHAPE = /^(?:\+?256|0)\d{9}$/

const toMsisdn = (raw: string) => {
  const t = raw.replace(/[\s-]/g, '')
  if (t.startsWith('+')) return t.slice(1)
  return t.startsWith('0') ? `256${t.slice(1)}` : t
}

// Mount only while open (see Wallet) so every deposit starts with a clean form, and so the
// request id below is new for each one: a retry of the same click is the same deposit.
interface Props { onClose: () => void; onDone: () => void }

export default function MomoDepositDialog({ onClose, onDone }: Props) {
  const [requestId] = useState(() => crypto.randomUUID())
  const [settings, setSettings] = useState<MomoDepositSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [network, setNetwork] = useState<'MTN' | 'AIRTEL'>('MTN')
  const [number, setNumber] = useState('')
  const [amount, setAmount] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [started, setStarted] = useState<MomoDeposit | null>(null)

  useEffect(() => {
    let active = true
    void supabase.from('platform_settings')
      .select('deposits_enabled, momo_deposit_min_ugx, momo_deposit_max_ugx, momo_deposit_intent_minutes')
      .maybeSingle()
      .then(({ data, error: e }) => {
        if (!active) return
        if (e) setError(e.message)
        setSettings((data ?? null) as MomoDepositSettings | null)
        setLoading(false)
      })
    return () => { active = false }
  }, [])

  const amountUgx = parseAmount(amount)
  const tooSmall = amountUgx !== null && !!settings && amountUgx < settings.momo_deposit_min_ugx
  const tooLarge = amountUgx !== null && !!settings && amountUgx > settings.momo_deposit_max_ugx
  const amountProblem = amount === '' ? null
    : amountUgx === null || amountUgx <= 0 ? 'Enter a whole number of shillings.'
    : tooSmall ? `The smallest deposit is ${formatUGX(settings?.momo_deposit_min_ugx)}.`
    : tooLarge ? `The largest single deposit is ${formatUGX(settings?.momo_deposit_max_ugx)}. Split a larger amount into several deposits.`
    : null
  const numberValid = NUMBER_SHAPE.test(number.replace(/[\s-]/g, ''))
  const canStart = !!settings?.deposits_enabled && amountUgx !== null && amountUgx > 0 && !amountProblem && numberValid

  const start = async () => {
    if (!canStart || amountUgx === null) return
    setBusy(true)
    setError(null)
    const { data: id, error: rpcError } = await supabase.rpc('initiate_momo_deposit', {
      _client_request_id: requestId, _amount_ugx: amountUgx,
      _momo_network: network, _momo_number: toMsisdn(number),
    })
    if (rpcError) {
      setBusy(false)
      return setError(rpcError.message)
    }
    // The function hands back the id only; the reference to quote is on the row.
    const { data: rows, error: readError } = await supabase.rpc('get_my_momo_deposits')
    setBusy(false)
    onDone()
    const created = ((rows ?? []) as MomoDeposit[]).find((d) => d.id === id)
    if (readError || !created) {
      return setError('Your deposit was started, but we could not load its reference. Close this and find it under Wallet.')
    }
    setStarted(created)
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Add money by Mobile Money</DialogTitle>
      <DialogContent>
        {loading && <LinearProgress />}
        {started ? (
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Alert severity="success">
              Your deposit of {formatUGX(started.amount_ugx)} is waiting for your payment.
            </Alert>
            <Box sx={{ p: 2, borderRadius: 1, bgcolor: 'action.hover' }}>
              <Typography variant="body2" color="text.secondary">Quote this reference</Typography>
              <Typography sx={{ fontWeight: 700, fontFamily: 'monospace', fontSize: '1.25rem' }}>{started.reference}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Pay exactly {formatUGX(started.amount_ugx)} from {started.momo_network === 'AIRTEL' ? 'Airtel' : 'MTN'}{' '}
                {formatMsisdn(started.momo_number)} before {dateTime(started.expires_at)}.
              </Typography>
              {momoPayTo.number && (
                <Typography sx={{ mt: 1 }}>
                  Send to {momoPayTo.name ? `${momoPayTo.name} · ` : ''}{momoPayTo.number}
                </Typography>
              )}
            </Box>
            <Typography variant="body2" color="text.secondary">
              Your wallet is credited when we receive the payment. A different amount, or a payment made
              after the time above, is held for our team to review instead of being credited. You can
              follow this deposit, or cancel it, under Wallet.
            </Typography>
            {error && <Alert severity="warning">{error}</Alert>}
          </Stack>
        ) : (
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            {settings && !settings.deposits_enabled && (
              <Alert severity="warning">Deposits are not available at the moment.</Alert>
            )}
            <Typography variant="body2" color="text.secondary">
              Tell us which number you will pay from. You then get a reference to quote when you pay.
              You can have one deposit waiting at a time.
            </Typography>
            <TextField select label="Network" value={network}
              onChange={(e) => setNetwork(e.target.value as 'MTN' | 'AIRTEL')}>
              <MenuItem value="MTN">MTN Mobile Money</MenuItem>
              <MenuItem value="AIRTEL">Airtel Money</MenuItem>
            </TextField>
            <TextField label="Mobile Money number" value={number} onChange={(e) => setNumber(e.target.value)}
              inputMode="tel" placeholder="0772 123 456"
              error={number !== '' && !numberValid}
              helperText={number !== '' && !numberValid ? 'Enter a Ugandan number, like 0772 123 456.' : 'The number you will pay from.'} />
            <TextField label="Amount (UGX)" value={amount} onChange={(e) => setAmount(e.target.value)}
              inputMode="numeric" error={!!amountProblem}
              helperText={amountProblem ?? (settings
                ? `${formatUGX(settings.momo_deposit_min_ugx)} to ${formatUGX(settings.momo_deposit_max_ugx)}. Valid for ${settings.momo_deposit_intent_minutes} minutes.`
                : ' ')} />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{started ? 'Close' : 'Cancel'}</Button>
        {!started && (
          <Button variant="contained" onClick={() => void start()} disabled={busy || !canStart}>
            {busy ? 'Starting…' : 'Get reference'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
