import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { dateTime, formatKg, formatUGX } from '../lib/format'

type OfferStatus = 'pending' | 'under_review' | 'negotiating' | 'buyer_agreed' | 'accepted' | 'rejected' | 'cancelled' | 'fulfilled'

interface Offer {
  id: string
  created_at: string
  status: OfferStatus
  commodity_name: string
  hub_name: string | null
  quantity_grams: number
  offered_price_per_kg_ugx: number
  notes: string | null
  admin_note: string | null
  negotiated_quantity_grams: number | null
  negotiated_price_per_kg_ugx: number | null
  negotiation_note: string | null
  fulfilment_reference: string | null
}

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

interface Commodity { id: string; name: string }
interface Hub { id: string; name: string }

const statusColor = (s: OfferStatus) => ({
  pending: 'warning', under_review: 'info', negotiating: 'secondary', buyer_agreed: 'info', accepted: 'success', rejected: 'error', cancelled: 'default', fulfilled: 'success',
}[s] as 'warning' | 'info' | 'secondary' | 'success' | 'error' | 'default')

async function fetchBulkPage() {
  const [o, c, h] = await Promise.all([
    supabase.rpc('get_my_bulk_offers'),
    supabase.from('commodities').select('id, name').eq('is_active', true).order('name'),
    supabase.from('hubs').select('id, name').eq('is_active', true).order('name'),
  ])
  return {
    error: (o.error ?? c.error ?? h.error)?.message ?? null,
    rows: (o.data ?? []) as Offer[],
    commodities: (c.data ?? []) as Commodity[],
    hubs: (h.data ?? []) as Hub[],
  }
}

export default function BulkOffers() {
  const [rows, setRows] = useState<Offer[]>([])
  const [commodities, setCommodities] = useState<Commodity[]>([])
  const [hubs, setHubs] = useState<Hub[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  // Kept until an offer is accepted by the server, so a retry cannot record it twice.
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ commodity_id: '', hub_id: '', quantity_kg: '', price: '', notes: '' })
  const [active, setActive] = useState<Offer | null>(null)
  const [messages, setMessages] = useState<BulkOfferMessage[]>([])
  const [msgBody, setMsgBody] = useState('')
  const [msgBusy, setMsgBusy] = useState(false)

  const acceptTerms = async () => {
    if (!active) return
    setMsgBusy(true); setError(null)
    const { error: e } = await supabase.rpc('accept_bulk_offer_terms', { _offer_id: active.id })
    setMsgBusy(false)
    if (e) { setError(e.message); return }
    setActive({ ...active, status: 'buyer_agreed' })
    void load()
  }

  const apply = useCallback((d: Awaited<ReturnType<typeof fetchBulkPage>>) => {
    setError(d.error)
    setRows(d.rows)
    setCommodities(d.commodities)
    setHubs(d.hubs)
    setLoading(false)
  }, [])

  const load = async () => {
    setLoading(true); setError(null)
    apply(await fetchBulkPage())
  }

  useEffect(() => {
    let active = true
    void fetchBulkPage().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [apply])

  const submit = async () => {
    setBusy(true); setError(null)
    const grams = Math.round(Number(form.quantity_kg) * 1000)
    const price = Math.round(Number(form.price))
    const { error } = await supabase.rpc('submit_bulk_offer', {
      _client_request_id: requestId,
      _commodity_id: form.commodity_id,
      _hub_id: form.hub_id || null,
      _quantity_grams: grams,
      _offered_price_per_kg_ugx: price,
      _notes: form.notes || null,
    })
    setBusy(false)
    if (error) { setError(error.message); return }
    setRequestId(crypto.randomUUID())
    setOpen(false)
    setForm({ commodity_id: '', hub_id: '', quantity_kg: '', price: '', notes: '' })
    void load()
  }

  const cancel = async (id: string) => {
    if (!confirm('Cancel this offer?')) return
    const { error } = await supabase.rpc('cancel_bulk_offer', { _offer_id: id })
    if (error) { setError(error.message); return }
    void load()
  }

  const loadMessages = async (offerId: string) => {
    const { data } = await supabase.rpc('list_bulk_offer_messages', { _offer_id: offerId })
    setMessages((data ?? []) as BulkOfferMessage[])
  }

  const openThread = (r: Offer) => {
    setActive(r)
    setMsgBody('')
    void loadMessages(r.id)
  }

  const postMessage = async () => {
    if (!active || !msgBody.trim()) return
    setMsgBusy(true); setError(null)
    const { error: e } = await supabase.rpc('post_bulk_offer_message', { _offer_id: active.id, _body: msgBody.trim() })
    setMsgBusy(false)
    if (e) { setError(e.message); return }
    setMsgBody('')
    await loadMessages(active.id)
  }

  const canSubmit = form.commodity_id && Number(form.quantity_kg) > 0 && Number(form.price) > 0

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <Box>
          <Typography variant="h3" component="h2">Bulk purchase offers</Typography>
          <Typography variant="body2" color="text.secondary">
            Submit a bulk purchase offer for review. Luba will review and respond with a status. Acceptance is a commercial decision; settlement is handled by operations.
          </Typography>
        </Box>
        <Button variant="contained" onClick={() => setOpen(true)}>New offer</Button>
      </Box>

      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      {!loading && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No offers yet. Submit a bulk offer to get started.</Typography></Paper>
      )}

      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>Commodity</TableCell>
                <TableCell>Hub</TableCell>
                <TableCell align="right">Quantity</TableCell>
                <TableCell align="right">Offer / kg</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Admin note</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(r.created_at)}</TableCell>
                  <TableCell>{r.commodity_name}</TableCell>
                  <TableCell>{r.hub_name ?? 'Any'}</TableCell>
                  <TableCell align="right">{formatKg(r.negotiated_quantity_grams ?? r.quantity_grams)}</TableCell>
                  <TableCell align="right">{formatUGX(r.negotiated_price_per_kg_ugx ?? r.offered_price_per_kg_ugx)}{r.negotiated_price_per_kg_ugx ? ' *' : ''}</TableCell>
                  <TableCell><Chip size="small" color={statusColor(r.status)} label={r.status.replace('_', ' ')} /></TableCell>
                  <TableCell>{r.admin_note ?? r.notes ?? '—'}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    <Button size="small" onClick={() => openThread(r)}>View</Button>
                    {(r.status === 'pending' || r.status === 'under_review' || r.status === 'negotiating' || r.status === 'buyer_agreed') && (
                      <Button size="small" color="inherit" onClick={() => void cancel(r.id)}>Cancel</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Dialog open={!!active} onClose={() => { if (!msgBusy) { setActive(null); setMessages([]) } }} fullWidth maxWidth="sm">
        <DialogTitle>Bulk offer</DialogTitle>
        <DialogContent>
          {active && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2"><strong>{active.commodity_name}</strong> · {formatKg(active.quantity_grams)} @ {formatUGX(active.offered_price_per_kg_ugx)}/kg</Typography>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Chip size="small" color={statusColor(active.status)} label={active.status.replace('_', ' ')} />
                {active.negotiated_price_per_kg_ugx && (
                  <Typography variant="body2" color="text.secondary">
                    Negotiated: {formatKg(active.negotiated_quantity_grams ?? active.quantity_grams)} @ {formatUGX(active.negotiated_price_per_kg_ugx)}/kg
                  </Typography>
                )}
              </Stack>
              {active.admin_note && <Alert severity="info">Admin note: {active.admin_note}</Alert>}
              {active.negotiation_note && <Alert severity="warning">Negotiation note: {active.negotiation_note}</Alert>}
              <div>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>Messages / negotiation history</Typography>
                {messages.length === 0 && <Typography variant="body2" color="text.secondary">No messages yet.</Typography>}
                <Stack spacing={1}>
                  {messages.map((m) => (
                    <Paper key={m.id} variant="outlined" sx={{ p: 1.25, bgcolor: m.actor_role === 'buyer' ? 'grey.50' : 'background.paper' }}>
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
                {active.status !== 'rejected' && active.status !== 'cancelled' && active.status !== 'fulfilled' && (
                  <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                    <TextField size="small" label="Message to Luba" value={msgBody} onChange={(e) => setMsgBody(e.target.value)} fullWidth />
                    <Button variant="outlined" onClick={() => void postMessage()} disabled={msgBusy || !msgBody.trim()}>Send</Button>
                  </Stack>
                )}
              </div>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {active?.negotiated_price_per_kg_ugx && (active.status === 'negotiating' || active.status === 'under_review') && (
            <Button variant="contained" onClick={() => void acceptTerms()} disabled={msgBusy}>Accept these terms</Button>
          )}
          <Button onClick={() => { setActive(null); setMessages([]) }}>Close</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={open} onClose={() => !busy && setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>New bulk purchase offer</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label="Commodity" value={form.commodity_id} onChange={(e) => setForm({ ...form, commodity_id: e.target.value })} required>
              {commodities.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>
            <TextField select label="Preferred hub (optional)" value={form.hub_id} onChange={(e) => setForm({ ...form, hub_id: e.target.value })}>
              <MenuItem value="">Any hub</MenuItem>
              {hubs.map((h) => <MenuItem key={h.id} value={h.id}>{h.name}</MenuItem>)}
            </TextField>
            <TextField label="Quantity (kg)" type="number" value={form.quantity_kg} onChange={(e) => setForm({ ...form, quantity_kg: e.target.value })} required />
            <TextField label="Offer price (UGX per kg)" type="number" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} required />
            <TextField label="Notes (optional)" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} multiline minRows={2} />
            <Alert severity="info">Submitting an offer does not move money or stock. Luba will review it and update the status.</Alert>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
          <Button variant="contained" onClick={() => void submit()} disabled={busy || !canSubmit}>{busy ? 'Submitting…' : 'Submit offer'}</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  )
}
