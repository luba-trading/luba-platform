import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { dateTime, formatKg, formatUGX } from '../../lib/format'

type OfferStatus = 'pending' | 'under_review' | 'negotiating' | 'buyer_agreed' | 'accepted' | 'rejected' | 'cancelled' | 'fulfilled'

interface Offer {
  id: string
  created_at: string
  status: OfferStatus
  buyer_name: string | null
  buyer_email: string | null
  buyer_phone: string | null
  commodity_name: string
  hub_name: string | null
  quantity_grams: number
  offered_price_per_kg_ugx: number
  notes: string | null
  admin_note: string | null
  negotiated_quantity_grams: number | null
  negotiated_price_per_kg_ugx: number | null
  negotiation_note: string | null
  fulfilled_at: string | null
  fulfilment_reference: string | null
}

interface CommercialSale {
  id: string
  source: 'bulk_offer' | 'manual'
  bulk_offer_id: string | null
  hub_name: string | null
  commodity_name: string
  buyer_name: string
  buyer_contact: string | null
  quantity_grams: number
  price_per_kg_ugx: number
  total_ugx: number
  ownership_source: 'luba' | 'farmer' | 'investor'
  status: 'draft' | 'confirmed' | 'fulfilled' | 'cancelled'
  payment_reference: string | null
  notes: string | null
  created_by_name: string | null
  created_at: string
}

interface Commodity { id: string; name: string }
interface Hub { id: string; name: string }

interface BulkOfferMessage {
  id: string
  actor_name: string
  actor_role: 'admin' | 'buyer'
  message_type: 'message' | 'counter' | 'status' | 'system'
  body: string | null
  quantity_grams: number | null
  price_per_kg_ugx: number | null
  created_at: string
}

const statusColor = (s: OfferStatus) => ({
  pending: 'warning', under_review: 'info', negotiating: 'secondary', buyer_agreed: 'info', accepted: 'success', rejected: 'error', cancelled: 'default', fulfilled: 'success',
}[s] as 'warning' | 'info' | 'secondary' | 'success' | 'error' | 'default')

const saleStatusColor = (s: CommercialSale['status']) => ({
  draft: 'default', confirmed: 'info', fulfilled: 'success', cancelled: 'default',
}[s] as 'default' | 'info' | 'success')

async function fetchOffers(filter: 'all' | OfferStatus) {
  const { data, error } = await supabase.rpc('admin_list_bulk_offers', {
    _status: filter === 'all' ? null : filter,
  })
  return { error: error?.message ?? null, rows: (data ?? []) as Offer[] }
}

async function fetchSales() {
  const { data, error } = await supabase.rpc('list_commercial_sales', { _limit: 100 })
  return { error: error?.message ?? null, rows: (data ?? []) as CommercialSale[] }
}

export default function AdminBulkOffers() {
  const [rows, setRows] = useState<Offer[]>([])
  const [sales, setSales] = useState<CommercialSale[]>([])
  const [commodities, setCommodities] = useState<Commodity[]>([])
  const [hubs, setHubs] = useState<Hub[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | OfferStatus>('all')
  const [active, setActive] = useState<Offer | null>(null)
  const [note, setNote] = useState('')
  const [negQty, setNegQty] = useState('')
  const [negPrice, setNegPrice] = useState('')
  const [payRef, setPayRef] = useState('')
  const [fulfilHubId, setFulfilHubId] = useState('')
  const [busy, setBusy] = useState(false)
  const [quoteHint, setQuoteHint] = useState<string | null>(null)
  const [quoteBusy, setQuoteBusy] = useState(false)
  const [messages, setMessages] = useState<BulkOfferMessage[]>([])
  const [msgLoading, setMsgLoading] = useState(false)
  const [msgBody, setMsgBody] = useState('')

  const load = useCallback(async () => {
    const [offers, salesRes] = await Promise.all([fetchOffers(filter), fetchSales()])
    setError(offers.error ?? salesRes.error ?? null)
    setRows(offers.rows)
    setSales(salesRes.rows)
    setLoading(false)
  }, [filter])

  useEffect(() => {
    let alive = true
    void (async () => {
      const [offers, salesRes] = await Promise.all([fetchOffers(filter), fetchSales()])
      if (!alive) return
      setError(offers.error ?? salesRes.error ?? null)
      setRows(offers.rows)
      setSales(salesRes.rows)
      setLoading(false)
    })()
    return () => { alive = false }
  }, [filter])

  useEffect(() => {
    let alive = true
    void Promise.all([
      supabase.from('commodities').select('id,name').order('name'),
      supabase.from('hubs').select('id,name').eq('is_active', true).order('name'),
    ]).then(([c, h]) => {
      if (!alive) return
      setCommodities((c.data ?? []) as Commodity[])
      setHubs((h.data ?? []) as Hub[])
    })
    return () => { alive = false }
  }, [])

  const decide = async (status: OfferStatus) => {
    if (!active) return
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('review_bulk_offer', {
      _offer_id: active.id,
      _status: status,
      _note: note || null,
    })
    setBusy(false)
    if (error) { setError(error.message); return }
    setMsgBody('')
    await loadMessages(active.id)
    void load()
  }

  const negotiate = async () => {
    if (!active) return
    const kg = Number(negQty)
    const price = Number(String(negPrice).replace(/[,\s]/g, ''))
    if (!Number.isFinite(kg) || kg <= 0) { setError('Enter a valid negotiated quantity (kg).'); return }
    if (!Number.isInteger(price) || price <= 0) { setError('Enter a valid negotiated price per kg (UGX).'); return }
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('negotiate_bulk_offer', {
      _offer_id: active.id,
      _negotiated_quantity_kg: kg,
      _negotiated_price_per_kg_ugx: price,
      _note: note || null,
    })
    setBusy(false)
    if (error) { setError(error.message); return }
    setMsgBody('')
    await loadMessages(active.id)
    void load()
  }

  const fulfil = async () => {
    if (!active) return
    if (!fulfilHubId) { setError('Select a dispatch hub to allocate stock for this sale.'); return }
    setBusy(true); setError(null)
    const { error } = await supabase.rpc('fulfil_bulk_offer', {
      _offer_id: active.id,
      _hub_id: fulfilHubId,
      _ownership_source: 'luba',
      _owner_id: null,
      _payment_reference: payRef || null,
      _notes: note || null,
    })
    setBusy(false)
    if (error) { setError(error.message); return }
    setActive(null); setNote(''); setPayRef(''); setFulfilHubId('')
    void load()
  }

  const suggestPrice = async () => {
    if (!active) return
    const commodity = commodities.find((c) => c.name === active.commodity_name)
    if (!commodity) { setQuoteHint('Commodity not found for pricing quote.'); return }
    const kg = Number(negQty)
    const qtyKg = Number.isFinite(kg) && kg > 0 ? kg : active.quantity_grams / 1000
    setQuoteBusy(true); setQuoteHint(null)
    const { data, error: e } = await supabase.rpc('quote_commodity_price', {
      _channel: 'bulk_buyer',
      _commodity_id: commodity.id,
      _quantity_kg: qtyKg,
    })
    setQuoteBusy(false)
    if (e) { setQuoteHint(`Quote failed: ${e.message}`); return }
    const q = ((data ?? []) as { resolved_price_per_kg_ugx: number | null; pricing_mode: string; basis: string | null; rule_note: string | null }[])[0]
    if (!q || q.resolved_price_per_kg_ugx == null) { setQuoteHint('No pricing rule/base price available for this commodity.'); return }
    setNegPrice(String(q.resolved_price_per_kg_ugx))
    const parts = [`Suggested ${formatUGX(q.resolved_price_per_kg_ugx)}/kg (${q.pricing_mode}${q.basis ? `, ${q.basis}` : ''})`]
    if (q.rule_note) parts.push(q.rule_note)
    setQuoteHint(parts.join(' · '))
  }

  const loadMessages = async (offerId: string) => {
    setMsgLoading(true)
    const { data } = await supabase.rpc('list_bulk_offer_messages', { _offer_id: offerId })
    setMessages((data ?? []) as BulkOfferMessage[])
    setMsgLoading(false)
  }

  const openOffer = (r: Offer) => {
    setActive(r)
    setNote(r.admin_note ?? '')
    setNegQty(String((r.negotiated_quantity_grams ?? r.quantity_grams) / 1000))
    setNegPrice(String(r.negotiated_price_per_kg_ugx ?? r.offered_price_per_kg_ugx))
    setPayRef(r.fulfilment_reference ?? '')
    setQuoteHint(null)
    setMsgBody('')
    setFulfilHubId(hubs.find((h) => h.name === r.hub_name)?.id ?? '')
    void loadMessages(r.id)
  }

  const postMessage = async () => {
    if (!active || !msgBody.trim()) return
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('post_bulk_offer_message', { _offer_id: active.id, _body: msgBody.trim() })
    setBusy(false)
    if (e) { setError(e.message); return }
    setMsgBody('')
    await loadMessages(active.id)
  }

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
        <div>
          <Typography variant="h3" component="h2">Bulk offers</Typography>
          <Typography variant="body2" color="text.secondary">Review, negotiate, accept, and fulfil bulk purchase offers. Fulfilment records a commercial sale.</Typography>
        </div>
        <TextField select size="small" label="Status" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} sx={{ minWidth: 180 }}>
          <MenuItem value="all">All</MenuItem>
          {['pending','under_review','negotiating','buyer_agreed','accepted','rejected','fulfilled','cancelled'].map((s) => <MenuItem key={s} value={s}>{s.replace('_', ' ')}</MenuItem>)}
        </TextField>
      </Stack>

      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      {!loading && rows.length === 0 && <Paper sx={{ p: 3 }}><Typography color="text.secondary">No bulk offers.</Typography></Paper>}

      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>Buyer</TableCell>
                <TableCell>Commodity</TableCell>
                <TableCell>Hub</TableCell>
                <TableCell align="right">Qty</TableCell>
                <TableCell align="right">Offer / kg</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Notes</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(r.created_at)}</TableCell>
                  <TableCell>
                    <Typography variant="body2">{r.buyer_name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.buyer_phone ?? r.buyer_email ?? ''}</Typography>
                  </TableCell>
                  <TableCell>{r.commodity_name}</TableCell>
                  <TableCell>{r.hub_name ?? 'Any'}</TableCell>
                  <TableCell align="right">{formatKg(r.quantity_grams)}</TableCell>
                  <TableCell align="right">{formatUGX(r.offered_price_per_kg_ugx)}</TableCell>
                  <TableCell><Chip size="small" color={statusColor(r.status)} label={r.status.replace('_', ' ')} /></TableCell>
                  <TableCell sx={{ maxWidth: 240 }}>{r.admin_note ?? r.notes ?? '—'}</TableCell>
                  <TableCell align="right">
                    {(r.status === 'pending' || r.status === 'under_review' || r.status === 'negotiating' || r.status === 'buyer_agreed' || r.status === 'accepted') && (
                      <Button size="small" variant="outlined" onClick={() => openOffer(r)}>Review</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Stack spacing={1.5} sx={{ mt: 2 }}>
        <div>
          <Typography variant="h3" component="h2">Commercial sales</Typography>
          <Typography variant="body2" color="text.secondary">Recorded commercial sales (from fulfilled bulk offers or manual admin entries).</Typography>
        </div>
        {!loading && sales.length === 0 && (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No commercial sales recorded yet.</Typography></Paper>
        )}
        {sales.length > 0 && (
          <TableContainer component={Paper}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Date</TableCell>
                  <TableCell>Buyer</TableCell>
                  <TableCell>Commodity</TableCell>
                  <TableCell>Hub</TableCell>
                  <TableCell align="right">Qty</TableCell>
                  <TableCell align="right">Price/kg</TableCell>
                  <TableCell align="right">Total</TableCell>
                  <TableCell>Source</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Reference</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {sales.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(s.created_at)}</TableCell>
                    <TableCell>
                      <Typography variant="body2">{s.buyer_name}</Typography>
                      <Typography variant="caption" color="text.secondary">{s.buyer_contact ?? ''}</Typography>
                    </TableCell>
                    <TableCell>{s.commodity_name}</TableCell>
                    <TableCell>{s.hub_name ?? '—'}</TableCell>
                    <TableCell align="right">{formatKg(s.quantity_grams)}</TableCell>
                    <TableCell align="right">{formatUGX(s.price_per_kg_ugx)}</TableCell>
                    <TableCell align="right">{formatUGX(s.total_ugx)}</TableCell>
                    <TableCell>{s.source === 'bulk_offer' ? 'Bulk offer' : 'Manual'}</TableCell>
                    <TableCell><Chip size="small" color={saleStatusColor(s.status)} label={s.status} /></TableCell>
                    <TableCell sx={{ maxWidth: 220 }}>
                      <Typography variant="body2">{s.payment_reference ?? '—'}</Typography>
                      {s.notes && <Typography variant="caption" color="text.secondary">{s.notes}</Typography>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Stack>

      <Dialog open={!!active} onClose={() => { if (!busy) { setActive(null); setMessages([]) } }} fullWidth maxWidth="sm">
        <DialogTitle>Review / negotiate bulk offer</DialogTitle>
        <DialogContent>
          {active && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2"><strong>{active.buyer_name}</strong> — {active.commodity_name} — {formatKg(active.quantity_grams)} @ {formatUGX(active.offered_price_per_kg_ugx)}/kg</Typography>
              {active.notes && <Alert severity="info">Buyer note: {active.notes}</Alert>}
              {active.negotiation_note && <Alert severity="warning">Negotiation: {active.negotiation_note}</Alert>}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField label="Negotiated qty (kg)" value={negQty} onChange={(e) => setNegQty(e.target.value)} fullWidth />
                <TextField label="Negotiated price/kg (UGX)" value={negPrice} onChange={(e) => setNegPrice(e.target.value)} fullWidth />
              </Stack>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Button size="small" variant="outlined" onClick={() => void suggestPrice()} disabled={quoteBusy || busy}>
                  {quoteBusy ? 'Checking…' : 'Suggest price from rules'}
                </Button>
                <Typography variant="caption" color="text.secondary">Uses pricing rules (bulk buyer channel) for this commodity/quantity.</Typography>
              </Stack>
              {quoteHint && <Alert severity="info">{quoteHint}</Alert>}
              <TextField label="Admin note / negotiation note" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} fullWidth />
              <TextField select label="Dispatch hub (for fulfilment/allocation)" value={fulfilHubId} onChange={(e) => setFulfilHubId(e.target.value)} fullWidth helperText="Required to allocate/dispatch Luba stock when fulfilling.">
                <MenuItem value="">Select hub…</MenuItem>
                {hubs.map((h) => <MenuItem key={h.id} value={h.id}>{h.name}</MenuItem>)}
              </TextField>
              <TextField label="Payment/fulfilment reference (for fulfilment)" value={payRef} onChange={(e) => setPayRef(e.target.value)} fullWidth />

              <div>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>Negotiation thread</Typography>
                {msgLoading && <Typography variant="body2" color="text.secondary">Loading messages…</Typography>}
                {!msgLoading && messages.length === 0 && <Typography variant="body2" color="text.secondary">No messages yet. Negotiations and status decisions will appear here.</Typography>}
                <Stack spacing={1}>
                  {messages.map((m) => (
                    <Paper key={m.id} variant="outlined" sx={{ p: 1.25, bgcolor: m.actor_role === 'admin' ? 'grey.50' : 'background.paper' }}>
                      <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
                        <Typography variant="caption" sx={{ fontWeight: 600 }}>
                          {m.actor_name} ({m.actor_role}){m.message_type === 'counter' ? ' · counter' : m.message_type === 'status' ? ' · status' : ''}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">{dateTime(m.created_at)}</Typography>
                      </Stack>
                      {m.message_type === 'counter' && (
                        <Typography variant="body2">{formatKg(m.quantity_grams ?? 0)} @ {formatUGX(m.price_per_kg_ugx ?? 0)}/kg</Typography>
                      )}
                      {m.body && <Typography variant="body2" color="text.secondary">{m.body}</Typography>}
                    </Paper>
                  ))}
                </Stack>
                <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                  <TextField size="small" label="Message to buyer" value={msgBody} onChange={(e) => setMsgBody(e.target.value)} fullWidth />
                  <Button variant="outlined" onClick={() => void postMessage()} disabled={busy || !msgBody.trim()}>Send</Button>
                </Stack>
              </div>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1, flexWrap: 'wrap' }}>
          <Button onClick={() => setActive(null)} disabled={busy}>Close</Button>
          <Button onClick={() => void decide('under_review')} disabled={busy}>Under review</Button>
          <Button onClick={() => void negotiate()} disabled={busy}>Save negotiation</Button>
          <Button color="error" onClick={() => void decide('rejected')} disabled={busy || !note.trim()}>Reject</Button>
          <Button color="success" onClick={() => void decide('accepted')}
            disabled={busy || !note.trim() || (!!active?.negotiated_price_per_kg_ugx && active.status !== 'buyer_agreed')}>
            {active?.negotiated_price_per_kg_ugx && active.status !== 'buyer_agreed' ? 'Waiting for buyer' : 'Accept'}
          </Button>
          <Button variant="contained" color="success" onClick={() => void fulfil()}
            disabled={busy || !fulfilHubId || active?.status !== 'accepted'}>Fulfil / record sale</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  )
}
