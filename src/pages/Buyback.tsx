import { useCallback, useEffect, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, LinearProgress, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { formatKg, formatUGX, kgToGrams, valueOf } from '../lib/format'
import { brand } from '../theme'
import type { BuybackArrangementPref, MyBuyback } from '../lib/types'

const dateTime = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium', timeStyle: 'short' })
const dateOnly = new Intl.DateTimeFormat('en-UG', { dateStyle: 'long' })
const when = (iso: string | null, whole = false) => (iso ? (whole ? dateOnly : dateTime).format(new Date(iso)) : '—')

/** What a holding the investor could sell back looks like, as the market screen sees it. */
interface Holding { hubId: string; hubName: string; commodityId: string; commodityName: string; grams: number }

/**
 * Grams the investor could sell back, by hub and commodity.
 *
 * `available_grams` and not `grams`: the total includes stock already reserved for
 * a collection, and offering produce that is spoken for would create a request the
 * database refuses. Names come from the same price and hub lists the market uses.
 */
async function loadHoldings(userId: string | undefined): Promise<{ error: string | null; holdings: Holding[] }> {
  if (!userId) return { error: null, holdings: [] }
  const [hb, p, h] = await Promise.all([
    supabase.from('holding_balances').select('*').eq('investor_id', userId).gt('grams', 0),
    supabase.from('current_prices').select('*').eq('is_active', true),
    supabase.from('hubs').select('id, code, name, district').eq('is_active', true),
  ])
  const error = [hb, p, h].find((r) => r.error)?.error?.message ?? null
  const prices = (p.data ?? []) as { commodity_id: string; name: string }[]
  const hubs = (h.data ?? []) as { id: string; name: string }[]
  const holdings = ((hb.data ?? []) as { hub_id: string; commodity_id: string; available_grams: number | null }[])
    .map((r) => ({
      hubId: r.hub_id,
      hubName: hubs.find((x) => x.id === r.hub_id)?.name ?? 'Hub',
      commodityId: r.commodity_id,
      commodityName: prices.find((x) => x.commodity_id === r.commodity_id)?.name ?? 'Commodity',
      grams: Number(r.available_grams ?? 0),
    }))
    .filter((r) => r.grams > 0)
  return { error, holdings }
}

async function loadMine(): Promise<{ error: string | null; rows: MyBuyback[] }> {
  const { data, error } = await supabase.rpc('get_my_buybacks')
  return { error: error?.message ?? null, rows: (data ?? []) as MyBuyback[] }
}

const requestChip = (s: MyBuyback['request_status']) => {
  switch (s) {
    case 'open': return <Chip size="small" label="Waiting for Luba" />
    case 'quoted': return <Chip size="small" color="warning" label="Offer to answer" />
    case 'matched': return <Chip size="small" color="info" label="Agreed — waiting on payment" />
    case 'completed': return <Chip size="small" color="success" label="Paid" />
    case 'expired': return <Chip size="small" label="Expired" />
    case 'withdrawn': return <Chip size="small" label="Declined" />
  }
}

/**
 * Sell produce back to Luba.
 *
 * Two things this screen has to get right, because they are the whole reason the
 * feature exists:
 *
 * 1. An offer with no money behind it is not an offer. Luba's funded offers settle
 *    the moment the investor accepts; a conditional one is a price and a date, and
 *    if the date passes the produce comes back. The screen says which is which in
 *    words rather than in a status column.
 * 2. Only the grams on the arrangement are affected. Asking reserves what you ask
 *    for; if Luba buys part of it, the rest goes back to being available, and the
 *    page shows that happening rather than leaving the investor guessing.
 */
export default function Buyback() {
  const userId = useAuth().session?.user.id
  const [rows, setRows] = useState<MyBuyback[]>([])
  const [holdings, setHoldings] = useState<Holding[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [answering, setAnswering] = useState<MyBuyback | null>(null)
  const [declining, setDeclining] = useState<MyBuyback | null>(null)

  const apply = (m: Awaited<ReturnType<typeof loadMine>>, h: Awaited<ReturnType<typeof loadHoldings>>) => {
    setError(m.error ?? h.error)
    setRows(m.rows)
    setHoldings(h.holdings)
    setLoading(false)
  }
  const reload = useCallback(async () => {
    const [m, h] = await Promise.all([loadMine(), loadHoldings(userId)])
    apply(m, h)
  }, [userId])

  useEffect(() => {
    let active = true
    void Promise.all([loadMine(), loadHoldings(userId)]).then(([m, h]) => { if (active) apply(m, h) })
    return () => { active = false }
  }, [userId])

  // Anything an investor has to act on goes first; the rest is history.
  //
  // `quoted` means Luba has offered and the investor has not answered: that is a
  // decision waiting on them, never an agreement. `matched` is what accepting a
  // conditional arrangement sets, so only those are "waiting to be paid".
  const offered = rows.filter((r) => r.request_status === 'quoted' && r.match_status === 'reserved')
  const waiting = rows.filter((r) => r.request_status === 'open')
  const agreed = rows.filter((r) => r.request_status === 'matched' && r.match_status === 'reserved')
  const history = rows.filter((r) =>
    ['completed', 'expired', 'withdrawn'].includes(r.request_status) || r.match_status === 'expired')

  const reserved = rows
    .filter((r) => r.match_status === 'reserved' && r.match_grams)
    .reduce((n, r) => n + (r.match_grams ?? 0), 0)

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Box>
        <Typography variant="h2" component="h1">Sell back to Luba</Typography>
        <Typography color="text.secondary">
          Ask Luba to buy your produce at your price. Luba answers with a price and a quantity —
          all of it or part of it — and you decide whether to accept.
        </Typography>
      </Box>

      {holdings.length === 0 && !loading ? (
        <Paper sx={{ p: 3 }}>
          <Typography sx={{ mb: 2 }}>
            You don’t hold any produce to sell back. Once you buy on the market, you can ask Luba
            to buy it from you here.
          </Typography>
          <Button component={RouterLink} to="/market" variant="contained">Go to the market</Button>
        </Paper>
      ) : (
        <Button variant="contained" onClick={() => setAsking(true)} sx={{ alignSelf: 'flex-start' }}>
          Ask Luba to buy
        </Button>
      )}

      {reserved > 0 && (
        <Alert severity="info">
          {formatKg(reserved)} is set aside for buy-backs in progress. It is still yours and still on
          your statement, but it cannot be sold or collected elsewhere until each arrangement settles,
          is declined, or expires.
        </Alert>
      )}

      {offered.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Offers waiting on you</Typography>
          <Stack spacing={2}>
            {offered.map((r) => <Offer key={r.match_id} row={r} onAccept={() => setAnswering(r)} onDecline={() => setDeclining(r)} />)}
          </Stack>
        </section>
      )}

      {agreed.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Agreed, waiting for Luba to pay</Typography>
          <Stack spacing={2}>
            {agreed.map((r) => (
              <Paper key={r.match_id} sx={{ p: 2.5 }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
                  <Typography sx={{ fontWeight: 600 }}>{formatKg(r.match_grams ?? 0)} of {r.commodity}</Typography>
                  {requestChip(r.request_status)}
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  {formatUGX(r.net_ugx)} on {when(r.due_at, true)}. If Luba has not paid by then the
                  arrangement expires, the produce returns to you, and you can sell it elsewhere.
                  Luba does not owe you anything for a missed date — this is a deadline, not a debt.
                </Typography>
              </Paper>
            ))}
          </Stack>
        </section>
      )}

      {waiting.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Waiting for Luba</Typography>
          <Stack spacing={2}>
            {waiting.map((r) => (
              <Paper key={r.request_id} sx={{ p: 2.5 }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
                  <Typography sx={{ fontWeight: 600 }}>{formatKg(r.requested_grams)} of {r.commodity} at {r.hub}</Typography>
                  {requestChip(r.request_status)}
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  You asked {formatUGX(r.asking_price_per_kg)} per kg on {when(r.requested_at)}. Luba has
                  not answered yet. Your produce stays yours and stays reserved for this request.
                </Typography>
              </Paper>
            ))}
          </Stack>
        </section>
      )}

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Past buy-backs</Typography>
        {history.length === 0 ? (
          <Paper sx={{ p: 3 }}>
            <Typography color="text.secondary">Nothing settled or expired yet.</Typography>
          </Paper>
        ) : (
          <Paper>
            {history.map((r, i) => (
              <Box key={r.match_id ?? r.request_id}>
                {i > 0 && <Divider />}
                <Box sx={{ p: 2.5 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 0.5, flexWrap: 'wrap' }}>
                    <Typography sx={{ fontWeight: 600 }}>
                      {formatKg(r.match_grams ?? r.requested_grams)} of {r.commodity}
                    </Typography>
                    {requestChip(r.request_status)}
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {r.match_status === 'settled'
                      ? `Luba bought it for ${formatUGX(r.net_ugx)} — the money is in your wallet.`
                      : r.request_status === 'expired' || r.match_status === 'expired'
                        ? 'The deadline passed without payment, so the produce came back to you.'
                        : 'You declined Luba’s offer. The produce is yours and available again.'}
                  </Typography>
                </Box>
              </Box>
            ))}
          </Paper>
        )}
      </section>

      {asking && (
        <AskDialog
          holdings={holdings}
          onClose={() => setAsking(false)}
          onDone={() => { setAsking(false); void reload() }}
        />
      )}
      {answering && (
        <AcceptDialog
          row={answering}
          onClose={() => setAnswering(null)}
          onDone={() => { setAnswering(null); void reload() }}
        />
      )}
      {declining && (
        <DeclineDialog
          row={declining}
          onClose={() => setDeclining(null)}
          onDone={() => { setDeclining(null); void reload() }}
        />
      )}
    </Stack>
  )
}

function Offer({ row: r, onAccept, onDecline }: { row: MyBuyback; onAccept: () => void; onDecline: () => void }) {
  return (
    <Paper sx={{ p: 2.5, borderLeft: `4px solid ${brand.field}` }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
        <Typography sx={{ fontWeight: 600 }}>
          {formatKg(r.match_grams ?? 0)} of {r.commodity} at {r.hub}
        </Typography>
        {r.funded
          ? <Chip size="small" color="success" label="Money is there now" />
          : <Chip size="small" color="warning" label={`Luba pays by ${when(r.due_at, true)}`} />}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Luba offers {formatUGX(r.price_per_kg)} per kg: {formatUGX(r.gross_ugx)} for the produce
        {r.fee_ugx ? `, less a ${formatUGX(r.fee_ugx)} fee, ` : ', '}
        so <strong>{formatUGX(r.net_ugx)}</strong> into your wallet.
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        {r.funded
          ? 'Accepting pays you immediately. You do not have to wait for anyone.'
          : 'Accepting does not pay you today. If Luba has not paid by the date above, the arrangement expires and the produce comes back to you.'}
      </Typography>
      <Stack direction="row" spacing={1}>
        <Button variant="contained" onClick={onAccept}>Accept {formatUGX(r.net_ugx)}</Button>
        <Button onClick={onDecline}>Decline</Button>
      </Stack>
    </Paper>
  )
}

function AskDialog({ holdings, onClose, onDone }: {
  holdings: Holding[]; onClose: () => void; onDone: () => void
}) {
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [pick, setPick] = useState(0)
  const [kg, setKg] = useState('')
  const [price, setPrice] = useState('')
  const [wants, setWants] = useState<BuybackArrangementPref>('funded')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const holding = holdings[pick]
  const grams = kg.trim() === '' ? null : kgToGrams(Number(kg.replace(/,/g, '')))
  const perKg = price.trim() === '' ? null : Math.round(Number(price.replace(/,/g, '')))
  const problem =
    kg.trim() === '' || price.trim() === '' ? null
    : grams === null || !Number.isFinite(grams) || grams <= 0 ? 'Enter a quantity in kg.'
    : !Number.isFinite(perKg ?? NaN) || (perKg ?? 0) <= 0 ? 'Enter a price per kg in shillings.'
    : grams > holding.grams ? `You hold ${formatKg(holding.grams)} here.`
    : null
  const ready = grams !== null && perKg !== null && !problem && !!holding

  const submit = async () => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('request_buyback', {
      _client_request_id: clientRequestId, _hub_id: holding.hubId, _commodity_id: holding.commodityId,
      _grams: grams, _asking_price_per_kg: perKg, _wants: wants, _note: note.trim() || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Ask Luba to buy</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField select label="What" value={pick} onChange={(e) => setPick(Number(e.target.value))}>
            {holdings.map((h, i) => (
              <MenuItem key={`${h.hubId}:${h.commodityId}`} value={i}>
                {h.commodityName} at {h.hubName} — {formatKg(h.grams)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="How much, in kg" value={kg} onChange={(e) => setKg(e.target.value)}
            inputMode="decimal" error={!!problem} helperText={problem ?? `You hold ${formatKg(holding?.grams ?? 0)}`}
          />
          <TextField
            label="Your asking price, per kg" value={price} onChange={(e) => setPrice(e.target.value)}
            inputMode="numeric"
            helperText={grams && perKg ? `That is ${formatUGX(valueOf(grams, perKg))} in total` : 'Luba may offer a different price.'}
          />
          <TextField select label="When do you need the money?" value={wants}
            onChange={(e) => setWants(e.target.value as BuybackArrangementPref)}
            helperText={wants === 'funded'
              ? 'Luba pays the moment you accept, if it can afford to.'
              : 'Luba names a date. If it misses the date, the produce comes back to you.'}>
            <MenuItem value="funded">Now — when I accept</MenuItem>
            <MenuItem value="conditional">I can wait for a date</MenuItem>
          </TextField>
          <TextField
            label="Anything Luba should know (optional)" value={note}
            onChange={(e) => setNote(e.target.value)} multiline minRows={2}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={!ready || busy}>
          {busy ? 'Sending…' : 'Send request'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function AcceptDialog({ row, onClose, onDone }: { row: MyBuyback; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('accept_buyback', { _match_id: row.match_id })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Accept Luba’s offer?</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <DialogContentText>
            {formatKg(row.match_grams ?? 0)} of {row.commodity} for {formatUGX(row.net_ugx)}, at{' '}
            {formatUGX(row.price_per_kg)} per kg. This is the final price and it cannot be changed afterwards.
          </DialogContentText>
          {row.funded
            ? <Alert severity="success">{formatUGX(row.net_ugx)} goes into your wallet as soon as you accept.</Alert>
            : <Alert severity="warning">
                Luba is not paying today. If it has not paid by {when(row.due_at, true)}, the arrangement
                expires and the produce returns to you. You can sell it elsewhere in the meantime only
                after that date.
              </Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Not yet</Button>
        <Button variant="contained" onClick={submit} disabled={busy}>
          {busy ? 'Accepting…' : 'Accept'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function DeclineDialog({ row, onClose, onDone }: { row: MyBuyback; onClose: () => void; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('decline_buyback', { _match_id: row.match_id, _reason: null })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Decline Luba’s offer?</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <DialogContentText>
            {formatKg(row.match_grams ?? 0)} of {row.commodity} becomes available to you again straight
            away. You can ask Luba for a different price, or sell it another way.
          </DialogContentText>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Keep it</Button>
        <Button variant="contained" color="warning" onClick={submit} disabled={busy}>
          {busy ? 'Declining…' : 'Decline'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
