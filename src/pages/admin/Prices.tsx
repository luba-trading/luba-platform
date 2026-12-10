import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  FormControlLabel, LinearProgress, Paper, Stack, Switch, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { formatUGX } from '../../lib/format'
import type { AdminCommodity, PriceRow } from '../../lib/types'

const dateTime = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium', timeStyle: 'short' })
/** A change bigger than this asks the admin to double-check before publishing. */
const BIG_CHANGE = 0.2

async function loadPrices() {
  const [c, p, w, s] = await Promise.all([
    supabase.from('commodities').select('id, code, name, is_active').order('name'),
    supabase.from('current_prices')
      .select('commodity_id, price_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, farmer_price_per_kg_ugx, published_at'),
    supabase.rpc('is_price_window_open'),
    supabase.from('platform_settings').select('price_window_minutes').maybeSingle(),
  ])
  const prices = new Map((p.data ?? []).map((r) => [r.commodity_id as string, r]))
  const commodities: AdminCommodity[] = (c.data ?? []).map((x) => {
    const r = prices.get(x.id)
    return {
      ...x,
      current: r ? {
        id: r.price_id, buy_price_per_kg_ugx: r.buy_price_per_kg_ugx, sell_price_per_kg_ugx: r.sell_price_per_kg_ugx,
        farmer_price_per_kg_ugx: r.farmer_price_per_kg_ugx, published_at: r.published_at,
      } : null,
    }
  })
  return {
    error: [c, p, w, s].find((r) => r.error)?.error?.message ?? null,
    commodities,
    windowOpen: Boolean(w.data),
    windowMinutes: Number(s.data?.price_window_minutes ?? 30),
  }
}

export default function Prices() {
  const [commodities, setCommodities] = useState<AdminCommodity[]>([])
  const [windowOpen, setWindowOpen] = useState(false)
  const [windowMinutes, setWindowMinutes] = useState(30)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [publishing, setPublishing] = useState<AdminCommodity | null>(null)
  const [history, setHistory] = useState<AdminCommodity | null>(null)

  const apply = (data: Awaited<ReturnType<typeof loadPrices>>) => {
    setError(data.error)
    setCommodities(data.commodities)
    setWindowOpen(data.windowOpen)
    setWindowMinutes(data.windowMinutes)
    setLoading(false)
  }
  const reload = useCallback(async () => apply(await loadPrices()), [])

  useEffect(() => {
    let active = true
    void loadPrices().then((data) => { if (active) apply(data) })
    return () => { active = false }
  }, [])

  const setTrading = async (c: AdminCommodity, open: boolean) => {
    setError(null)
    const { error: e } = await supabase.from('commodities').update({ is_active: open }).eq('id', c.id)
    if (e) return setError(e.message)
    void reload()
  }

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Alert severity={windowOpen ? 'success' : 'info'}>
        {windowOpen
          ? 'The publishing window is open. Prices published now are the scheduled update.'
          : `Prices are published at 09:00 and 21:00 (within ${windowMinutes} minutes either side). A change outside those times is recorded as an emergency and needs a reason.`}
      </Alert>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Commodity prices</Typography>
        {commodities.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No commodities have been set up yet.</Typography></Paper>
        ) : (
          <Paper>
            {commodities.map((c, i) => (
              <Box key={c.id}>
                {i > 0 && <Divider />}
                <Stack spacing={1.5} sx={{ p: 2 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Typography sx={{ fontWeight: 600, flex: 1 }}>{c.name} <Typography component="span" color="text.secondary">· {c.code}</Typography></Typography>
                    <Chip size="small" label={c.is_active ? 'Trading' : 'Closed'} color={c.is_active ? 'success' : 'default'} />
                  </Stack>
                  {c.current ? (
                    <Box>
                      <Typography variant="body2">
                        Investors buy at <b>{formatUGX(c.current.buy_price_per_kg_ugx)}</b>/kg · buy-back <b>{formatUGX(c.current.sell_price_per_kg_ugx)}</b>/kg
                        {c.current.farmer_price_per_kg_ugx ? ` · farmer ${formatUGX(c.current.farmer_price_per_kg_ugx)}/kg` : ''}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        Published {dateTime.format(new Date(c.current.published_at))}
                      </Typography>
                    </Box>
                  ) : (
                    <Typography variant="body2" color="text.secondary">No price published yet.</Typography>
                  )}
                  <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
                    <Button variant="contained" size="small" onClick={() => setPublishing(c)}>Publish price</Button>
                    <Button size="small" onClick={() => setHistory(c)} disabled={!c.current}>History</Button>
                    <Box sx={{ flex: 1 }} />
                    <FormControlLabel label="Open for trading" control={
                      <Switch checked={c.is_active} disabled={!c.current && !c.is_active}
                        onChange={(e) => void setTrading(c, e.target.checked)} />} />
                  </Stack>
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>

      {publishing && (
        <PublishDialog commodity={publishing} emergencyRequired={!windowOpen && !!publishing.current}
          onClose={() => setPublishing(null)} onDone={() => { setPublishing(null); void reload() }} />
      )}
      {history && <HistoryDialog commodity={history} onClose={() => setHistory(null)} />}
    </Stack>
  )
}

const parseUgx = (s: string) => {
  const n = Number(s.replace(/[,\s]/g, ''))
  return s.trim() !== '' && Number.isSafeInteger(n) && n > 0 ? n : null
}

interface PublishProps {
  commodity: AdminCommodity
  emergencyRequired: boolean
  onClose: () => void
  onDone: () => void
}

// Mounted only while open so each publish starts from the current price.
function PublishDialog({ commodity, emergencyRequired, onClose, onDone }: PublishProps) {
  const cur = commodity.current
  const [buy, setBuy] = useState(cur ? String(cur.buy_price_per_kg_ugx) : '')
  const [sell, setSell] = useState(cur ? String(cur.sell_price_per_kg_ugx) : '')
  const [farmer, setFarmer] = useState(cur?.farmer_price_per_kg_ugx ? String(cur.farmer_price_per_kg_ugx) : '')
  const [emergencyChoice, setEmergency] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const emergency = emergencyRequired || emergencyChoice
  const buyN = parseUgx(buy)
  const sellN = parseUgx(sell)
  const farmerN = farmer.trim() === '' ? null : parseUgx(farmer)
  const farmerInvalid = farmer.trim() !== '' && farmerN === null
  const spreadInvalid = buyN !== null && sellN !== null && sellN > buyN
  const valid = buyN !== null && sellN !== null && !spreadInvalid && !farmerInvalid && (!emergency || note.trim() !== '')

  const change = (next: number | null, prev: number | undefined) =>
    next !== null && prev ? Math.abs(next - prev) / prev : 0
  const bigChange = cur && Math.max(change(buyN, cur.buy_price_per_kg_ugx), change(sellN, cur.sell_price_per_kg_ugx)) > BIG_CHANGE

  const submit = async () => {
    if (!valid) return
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('publish_price', {
      _commodity_id: commodity.id, _buy_price_per_kg: buyN, _sell_price_per_kg: sellN,
      _farmer_price_per_kg: farmerN, _is_emergency: emergency, _note: note.trim() || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Publish {commodity.name} price</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            Prices are per kg in whole shillings. Trades already confirmed keep the price they were made at.
          </Typography>
          <TextField label="Investors buy at (UGX/kg)" value={buy} onChange={(e) => setBuy(e.target.value)}
            inputMode="numeric" error={buy !== '' && buyN === null} autoFocus />
          <TextField label="Buy-back from investors (UGX/kg)" value={sell} onChange={(e) => setSell(e.target.value)}
            inputMode="numeric" error={(sell !== '' && sellN === null) || spreadInvalid}
            helperText={spreadInvalid ? 'Cannot be higher than the price investors buy at.' : ' '} />
          <TextField label="Farmer price (UGX/kg, optional)" value={farmer} onChange={(e) => setFarmer(e.target.value)}
            inputMode="numeric" error={farmerInvalid} />
          {emergencyRequired ? (
            <Alert severity="warning">Outside the 09:00 / 21:00 publishing window, so this is an emergency change.</Alert>
          ) : cur && (
            <FormControlLabel label="Emergency change" control={
              <Checkbox checked={emergencyChoice} onChange={(e) => setEmergency(e.target.checked)} />} />
          )}
          <TextField label={emergency ? 'Reason for the emergency change' : 'Note (optional)'} value={note}
            onChange={(e) => setNote(e.target.value)} multiline minRows={emergency ? 2 : 1} />
          {bigChange && (
            <Alert severity="warning">This moves the price by more than {BIG_CHANGE * 100}%. Check the figures before publishing.</Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !valid}>
          {busy ? 'Publishing…' : 'Publish'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function HistoryDialog({ commodity, onClose }: { commodity: AdminCommodity; onClose: () => void }) {
  const [rows, setRows] = useState<PriceRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void supabase.from('commodity_prices')
      .select('id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, farmer_price_per_kg_ugx, is_emergency_override, note, published_at, publisher:profiles!published_by(full_name, email)')
      .eq('commodity_id', commodity.id).order('published_at', { ascending: false }).limit(30)
      .then(({ data, error: e }) => {
        if (!active) return
        setError(e?.message ?? null)
        setRows((data ?? []) as unknown as PriceRow[])
      })
    return () => { active = false }
  }, [commodity.id])

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{commodity.name} price history</DialogTitle>
      <DialogContent>
        {rows === null && <LinearProgress />}
        {error && <Alert severity="error">{error}</Alert>}
        {rows?.map((r, i) => (
          <Box key={r.id}>
            {i > 0 && <Divider />}
            <Box sx={{ py: 1.5 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Typography sx={{ fontWeight: 600, flex: 1 }}>
                  {formatUGX(r.buy_price_per_kg_ugx)} / {formatUGX(r.sell_price_per_kg_ugx)}
                  {r.farmer_price_per_kg_ugx ? ` · farmer ${formatUGX(r.farmer_price_per_kg_ugx)}` : ''}
                </Typography>
                {r.is_emergency_override && <Chip size="small" color="warning" label="Emergency" />}
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {dateTime.format(new Date(r.published_at))} · {r.publisher?.full_name || r.publisher?.email || 'Unknown'}
              </Typography>
              {r.note && <Typography variant="body2" color="text.secondary">{r.note}</Typography>}
            </Box>
          </Box>
        ))}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  )
}
