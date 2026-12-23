import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, LinearProgress, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { dateOnly, formatKg, formatUGX, kgToGrams, valueOf } from '../../lib/format'
import type { BuybackQueueRow } from '../../lib/types'


async function loadQueue(): Promise<{ error: string | null; rows: BuybackQueueRow[] }> {
  const { data, error } = await supabase.rpc('list_buyback_queue')
  return { error: error?.message ?? null, rows: (data ?? []) as BuybackQueueRow[] }
}

const statusChip = (r: BuybackQueueRow) => {
  if (r.status === 'open') return <Chip size="small" color="warning" label="Needs a price" />
  if (r.match_status === 'reserved' && r.funded) return <Chip size="small" color="success" label="Funded — pays on accept" />
  if (r.match_status === 'reserved') return <Chip size="small" color="info" label="Conditional — waiting to pay" />
  return <Chip size="small" label={r.status} />
}

/**
 * The buy-back queue.
 *
 * Two rules decide what this screen may offer, and the form enforces both rather
 * than leaving an admin to remember them:
 *
 * 1. A funded offer is capped by cash on the platform side, minus everything
 *    already promised to arrangements in progress. The figure is at the top of
 *    the screen and the form refuses an amount above it.
 * 2. An offer with no money behind it must carry a date, and that arrangement
 *    expires. The form will not submit a conditional offer without one.
 *
 * Luba cannot quote more than the investor asked for, but it may quote less —
 * "all or part" is the investor's expectation, not an admin's afterthought.
 */
export default function AdminBuyback() {
  const [rows, setRows] = useState<BuybackQueueRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [quoting, setQuoting] = useState<BuybackQueueRow | null>(null)
  const [settling, setSettling] = useState<BuybackQueueRow | null>(null)

  const apply = (d: Awaited<ReturnType<typeof loadQueue>>) => {
    setError(d.error); setRows(d.rows); setLoading(false)
  }
  const reload = useCallback(async () => apply(await loadQueue()), [])

  useEffect(() => {
    let active = true
    void loadQueue().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [])

  const [expiring, setExpiring] = useState(false)
  const [expired, setExpired] = useState<string | null>(null)

  const runExpiry = async () => {
    setExpiring(true); setExpired(null); setError(null)
    const { data, error: e } = await supabase.rpc('run_buyback_expiry')
    if (e) setError(e.message)
    else {
      await reload()
      setExpired(data ? `Expired: ${data}. The produce is back with the investors.` : 'Nothing was past its deadline.')
    }
    setExpiring(false)
  }

  const available = rows[0]?.available_ugx ?? 0
  const needsPrice = rows.filter((r) => r.status === 'open')
  // `matched` means the investor accepted. A `quoted` row with a match is only an
  // offer made, so it belongs under "waiting on the investor" — putting it here
  // would tell an admin they owe money the investor has not agreed to take.
  const awaitingPayment = rows.filter((r) => r.status === 'matched' && r.match_status === 'reserved')
  const waitingOnInvestor = rows.filter((r) => r.status === 'quoted' && r.match_status === 'reserved')

  return (
    <Stack spacing={3}>
        {loading && <LinearProgress />}
        {error && <Alert severity="error">{error}</Alert>}

        <Box>
          <Typography variant="h2" component="h1">Buy-backs</Typography>
          <Typography color="text.secondary">
            Investors asking Luba to buy their produce. Quote a price and a quantity; they accept or decline.
          </Typography>
          <Stack direction="row" spacing={2} sx={{ mt: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button size="small" variant="outlined" onClick={() => void runExpiry()} disabled={expiring}>
              Run expiry now
            </Button>
            <Typography variant="body2" color="text.secondary">
              Offers past their deadline also expire by themselves every 5 minutes.
            </Typography>
          </Stack>
          {expired && <Alert severity="info" sx={{ mt: 1.5 }}>{expired}</Alert>}
        </Box>

        <Paper sx={{ p: 2.5 }}>
          <Typography color="text.secondary">Luba can fund right now</Typography>
          <Typography variant="h2" component="p">{formatUGX(available)}</Typography>
          <Typography variant="body2" color="text.secondary">
            Cash on the trading account, less what is already promised to arrangements in progress.
            A funded offer above this is refused, here and in the database.
          </Typography>
        </Paper>

        {needsPrice.length > 0 && (
          <section>
            <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Waiting for a price</Typography>
            <Stack spacing={2}>
              {needsPrice.map((r) => (
                <Paper key={r.request_id} sx={{ p: 2.5 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
                    <Typography sx={{ fontWeight: 600 }}>
                      {formatKg(r.grams)} of {r.commodity} at {r.hub}
                    </Typography>
                    {statusChip(r)}
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {r.investor_name ?? 'Investor'}
                    {r.investor_phone ? ` · ${r.investor_phone}` : ''} asks {formatUGX(r.asking_price_per_kg)} per kg (
                    {formatUGX(valueOf(r.grams, r.asking_price_per_kg))} for the lot)
                    {r.wants === 'conditional' ? ', and can wait for a date.' : ', and wants the money now.'}
                  </Typography>
                  {r.note && (
                    <Typography variant="body2" sx={{ mt: 1, fontStyle: 'italic' }}>“{r.note}”</Typography>
                  )}
                  <Button variant="contained" sx={{ mt: 2 }} onClick={() => setQuoting(r)}>Quote a price</Button>
                </Paper>
              ))}
            </Stack>
          </section>
        )}

        {awaitingPayment.length > 0 && (
          <section>
            <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Agreed, waiting for Luba to pay</Typography>
            <Stack spacing={2}>
              {awaitingPayment.map((r) => (
                <Paper key={r.match_id} sx={{ p: 2.5 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
                    <Typography sx={{ fontWeight: 600 }}>
                      {formatKg(r.match_grams ?? 0)} of {r.commodity}, {formatUGX(r.match_net_ugx)} to pay
                    </Typography>
                    {statusChip(r)}
                  </Stack>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                    {r.investor_name ?? 'Investor'} accepted {formatUGX(r.match_price_per_kg)} per kg, due{' '}
                    {r.due_at ? dateOnly(r.due_at) : '—'}. If the date passes, the
                    arrangement expires and the produce goes back to them.
                  </Typography>
                  <Button
                    variant="contained" onClick={() => setSettling(r)}
                    disabled={(r.match_net_ugx ?? 0) > available}
                  >
                    Pay {formatUGX(r.match_net_ugx)} and take the stock
                  </Button>
                  {(r.match_net_ugx ?? 0) > available && (
                    <Typography variant="body2" color="error" sx={{ mt: 1 }}>
                      Not enough cash to settle this. Let it expire, or top up the trading account.
                    </Typography>
                  )}
                </Paper>
              ))}
            </Stack>
          </section>
        )}

        {waitingOnInvestor.length > 0 && (
          <section>
            <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Offered, waiting on the investor</Typography>
            <Paper>
              {waitingOnInvestor.map((r, i) => (
                <Box key={r.match_id}>
                  {i > 0 && <Divider />}
                  <Box sx={{ p: 2 }}>
                    <Typography variant="body2">
                      {formatKg(r.match_grams ?? 0)} of {r.commodity} to {r.investor_name ?? 'an investor'} for{' '}
                      {formatUGX(r.match_net_ugx)} —{' '}
                      {r.funded
                        ? 'they accept and it is paid immediately.'
                        : `waiting on them to accept a date of ${r.due_at ? dateOnly(r.due_at) : '—'}.`}
                    </Typography>
                  </Box>
                </Box>
              ))}
            </Paper>
          </section>
        )}

        {!loading && rows.length === 0 && (
          <Paper sx={{ p: 3 }}>
            <Typography color="text.secondary">Nobody has asked Luba to buy anything yet.</Typography>
          </Paper>
        )}

        {quoting && (
          <QuoteDialog
            row={quoting} available={available}
            onClose={() => setQuoting(null)}
            onDone={() => { setQuoting(null); void reload() }}
          />
        )}
        {settling && (
          <SettleDialog
            row={settling}
            onClose={() => setSettling(null)}
            onDone={() => { setSettling(null); void reload() }}
          />
        )}
    </Stack>
  )
}

function QuoteDialog({ row, available, onClose, onDone }: {
  row: BuybackQueueRow; available: number; onClose: () => void; onDone: () => void
}) {
  const [kg, setKg] = useState((row.grams / 1000).toString())
  const [price, setPrice] = useState(row.asking_price_per_kg.toString())
  const [funded, setFunded] = useState(row.wants === 'funded')
  const [days, setDays] = useState('7')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const grams = kgToGrams(Number(kg.replace(/,/g, '')))
  const perKg = Math.round(Number(price.replace(/,/g, '')))
  const gross = Number.isFinite(grams) && Number.isFinite(perKg) ? valueOf(grams, perKg) : 0
  const problem =
    !Number.isFinite(grams) || grams <= 0 ? 'Enter a quantity in kg.'
    : grams > row.grams ? `They asked for ${formatKg(row.grams)}; offer that or less.`
    : !Number.isFinite(perKg) || perKg <= 0 ? 'Enter a price per kg.'
    : funded && gross > available ? `That needs ${formatUGX(gross)} and only ${formatUGX(available)} is available.`
    : null
  const ready = !problem

  const submit = async () => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('quote_buyback', {
      _request_id: row.request_id, _grams: grams, _price_per_kg: perKg,
      _funded: funded, _days_to_settle: funded ? null : Number(days),
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Quote {row.commodity} to {row.investor_name ?? 'the investor'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            label="How much, in kg" value={kg} onChange={(e) => setKg(e.target.value)} inputMode="decimal"
            error={!!problem} helperText={`They asked for ${formatKg(row.grams)}. Offer less and the rest stays theirs.`}
          />
          <TextField
            label="Price per kg" value={price} onChange={(e) => setPrice(e.target.value)} inputMode="numeric"
            helperText={gross ? `Comes to ${formatUGX(gross)} in total` : 'They asked ' + formatUGX(row.asking_price_per_kg)}
          />
          <TextField
            select label="Can Luba pay now?" value={funded ? 'yes' : 'no'}
            onChange={(e) => setFunded(e.target.value === 'yes')}
            helperText={funded
              ? 'They are paid the moment they accept. Only offer this if the cash is there.'
              : 'They are not paid now. The arrangement expires if Luba misses the date.'}>
            <MenuItem value="yes">Yes — pay on acceptance</MenuItem>
            <MenuItem value="no">No — agree a date instead</MenuItem>
          </TextField>
          {!funded && (
            <TextField
              label="Pay within, days" value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric"
              helperText="The investor sees this date before accepting."
            />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={!ready || busy}>
          {busy ? 'Sending…' : 'Send the offer'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function SettleDialog({ row, onClose, onDone }: { row: BuybackQueueRow; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('settle_buyback', { _match_id: row.match_id })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Pay {formatUGX(row.match_net_ugx)}?</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <DialogContentText>
            {formatKg(row.match_grams ?? 0)} of {row.commodity} becomes Luba’s the moment this is
            confirmed, and {formatUGX(row.match_net_ugx)} leaves the trading account for{' '}
            {row.investor_name ?? 'the investor'}’s wallet. This cannot be undone.
          </DialogContentText>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={busy}>
          {busy ? 'Paying…' : 'Confirm payment'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
