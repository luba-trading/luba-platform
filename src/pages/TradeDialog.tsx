import { useEffect, useState } from 'react'
import {
  Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, MenuItem, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { formatKg, formatUGX, kgToGrams } from '../lib/format'
import { brand } from '../theme'
import type { Hub, Receipt, TradeQuote } from '../lib/types'

interface Props {
  open: boolean
  side: 'buy' | 'sell'
  commodityId: string
  commodityName: string
  hubs: Hub[]                    // hubs the user can pick from
  maxGramsByHub: Record<string, number>
  fixedHubId?: string
  onClose: () => void
  onDone: () => void
}

export default function TradeDialog(props: Props) {
  const { open, side, commodityId, commodityName, hubs, maxGramsByHub, fixedHubId, onClose, onDone } = props
  const [hubId, setHubId] = useState(fixedHubId ?? hubs[0]?.id ?? '')
  const [kg, setKg] = useState('')
  const [quote, setQuote] = useState<TradeQuote | null>(null)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [receipt, setReceipt] = useState<Receipt | null>(null)

  useEffect(() => {
    if (!quote) return
    const tick = () => setSecondsLeft(Math.max(0, Math.round((new Date(quote.expires_at).getTime() - Date.now()) / 1000)))
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [quote])

  const max = maxGramsByHub[hubId] ?? 0
  const grams = kgToGrams(Number(kg) || 0)
  const verb = side === 'buy' ? 'Buy' : 'Sell'

  const getQuote = async () => {
    setBusy(true)
    setError(null)
    const { data, error } = await supabase.rpc('create_trade_quote', {
      _side: side, _commodity_id: commodityId, _hub_id: hubId, _grams: grams,
    })
    setBusy(false)
    if (error) setError(error.message)
    else setQuote(data as TradeQuote)
  }

  const confirm = async () => {
    if (!quote) return
    setBusy(true)
    setError(null)
    const { data: entryId, error } = await supabase.rpc('execute_trade_quote', { _quote_id: quote.id })
    if (error) {
      setBusy(false)
      setError(error.message)
      setQuote(null)
      return
    }

    // The trade is done. execute_trade_quote returns the journal entry it posted,
    // and receipt_ref derives the reference from that entry — so this shows the
    // exact reference the confirmation message carries, not a guessed "latest".
    const { data: ref } = entryId
      ? await supabase.rpc('receipt_ref', { _entry_id: entryId })
      : { data: null }
    const { data: receipts } = ref
      ? { data: null }
      : await supabase.rpc('get_my_receipts', { _limit: 5 })

    setBusy(false)
    setDone(true)
    setReceipt(
      ref ? { receipt_ref: ref as string } as Receipt
        : ((receipts ?? []) as unknown as Receipt[])
            .find((r) => r.entry_type === (side === 'buy' ? 'trade_buy' : 'trade_sell')) ?? null,
    )
    onDone()
  }

  const expired = quote !== null && secondsLeft === 0

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{verb} {commodityName}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}

          {done ? (
            <Stack spacing={2}>
              <Alert severity="success">
                {side === 'buy' ? 'Bought' : 'Sold'} {formatKg(quote?.grams)} of {commodityName}.
              </Alert>
              {quote && (
                <Stack spacing={1}>
                  <Row label="Quantity" value={formatKg(quote.grams)} />
                  <Row label="Price per kg" value={formatUGX(quote.price_per_kg_ugx)} />
                  <Row label="Value" value={formatUGX(quote.gross_ugx)} />
                  <Row label="Transaction fee" value={formatUGX(quote.fee_ugx)} />
                  <Row label={side === 'buy' ? 'Paid from your wallet' : 'Added to your wallet'}
                    value={formatUGX(quote.net_ugx)} strong />
                  <Divider />
                  {receipt ? (
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                      <Typography color="text.secondary">Reference</Typography>
                      <Chip
                        size="small" label={receipt.receipt_ref}
                        sx={{ fontFamily: 'ui-monospace, monospace', fontWeight: 600 }}
                      />
                    </Stack>
                  ) : (
                    <Typography variant="body2" color="text.secondary">
                      Your reference is on the confirmation we sent you.
                    </Typography>
                  )}
                  <Typography variant="body2" color="text.secondary">
                    We have sent this to you by SMS and email. Keep the reference — quote it if you ever
                    need us to look at this trade.
                  </Typography>
                </Stack>
              )}
            </Stack>
          ) : !quote ? (
            <>
              <TextField
                select label="Hub" value={hubId} disabled={!!fixedHubId}
                onChange={(e) => setHubId(e.target.value)}
                helperText={`${side === 'buy' ? 'Available' : 'You hold'}: ${formatKg(max)}`}
              >
                {hubs.map((h) => <MenuItem key={h.id} value={h.id}>{h.name}</MenuItem>)}
              </TextField>
              <TextField
                label="Quantity (kg)" type="number" value={kg} inputMode="decimal"
                onChange={(e) => setKg(e.target.value)}
                error={grams > max}
                helperText={grams > max ? 'More than is available' : ' '}
              />
            </>
          ) : (
            <Stack spacing={1}>
              <Row label="Quantity" value={formatKg(quote.grams)} />
              <Row label="Price per kg" value={formatUGX(quote.price_per_kg_ugx)} />
              <Row label="Value" value={formatUGX(quote.gross_ugx)} />
              <Row label="Transaction fee" value={formatUGX(quote.fee_ugx)} />
              <Row label={side === 'buy' ? 'You pay' : 'You receive'} value={formatUGX(quote.net_ugx)} strong />
              <Typography variant="body2" color={expired ? 'error' : 'text.secondary'}>
                {expired ? 'This price has expired. Get a new price to continue.' : `Price held for ${secondsLeft}s`}
              </Typography>
            </Stack>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {done ? (
          <Button variant="contained" onClick={onClose}>Done</Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={busy}>Cancel</Button>
            {!quote || expired ? (
              <Button variant="contained" onClick={() => { setQuote(null); void getQuote() }}
                disabled={busy || grams <= 0 || grams > max}>
                Get price
              </Button>
            ) : (
              <Button variant="contained" onClick={confirm} disabled={busy}>
                Confirm {side === 'buy' ? 'purchase' : 'sale'}
              </Button>
            )}
          </>
        )}
      </DialogActions>
    </Dialog>
  )
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
      <Typography color="text.secondary">{label}</Typography>
      <Typography sx={{ fontWeight: strong ? 700 : 400, color: strong ? brand.field : undefined }}>{value}</Typography>
    </Stack>
  )
}
