import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { dateTime, formatKg, formatUGX } from '../lib/format'

type OfferStatus = 'pending' | 'under_review' | 'accepted' | 'rejected' | 'cancelled'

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
}

interface Commodity { id: string; name: string }
interface Hub { id: string; name: string }

const statusColor = (s: OfferStatus) => ({
  pending: 'warning', under_review: 'info', accepted: 'success', rejected: 'error', cancelled: 'default',
}[s] as 'warning' | 'info' | 'success' | 'error' | 'default')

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
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ commodity_id: '', hub_id: '', quantity_kg: '', price: '', notes: '' })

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
      _client_request_id: crypto.randomUUID(),
      _commodity_id: form.commodity_id,
      _hub_id: form.hub_id || null,
      _quantity_grams: grams,
      _offered_price_per_kg_ugx: price,
      _notes: form.notes || null,
    })
    setBusy(false)
    if (error) { setError(error.message); return }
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
                  <TableCell align="right">{formatKg(r.quantity_grams)}</TableCell>
                  <TableCell align="right">{formatUGX(r.offered_price_per_kg_ugx)}</TableCell>
                  <TableCell><Chip size="small" color={statusColor(r.status)} label={r.status.replace('_', ' ')} /></TableCell>
                  <TableCell>{r.admin_note ?? r.notes ?? '—'}</TableCell>
                  <TableCell align="right">
                    {(r.status === 'pending' || r.status === 'under_review') && (
                      <Button size="small" color="inherit" onClick={() => void cancel(r.id)}>Cancel</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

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
