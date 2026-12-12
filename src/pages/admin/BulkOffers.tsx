import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { dateTime, formatKg, formatUGX } from '../../lib/format'

type OfferStatus = 'pending' | 'under_review' | 'accepted' | 'rejected' | 'cancelled'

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
}

const statusColor = (s: OfferStatus) => ({
  pending: 'warning', under_review: 'info', accepted: 'success', rejected: 'error', cancelled: 'default',
}[s] as 'warning' | 'info' | 'success' | 'error' | 'default')

async function fetchOffers(filter: 'all' | OfferStatus) {
  const { data, error } = await supabase.rpc('admin_list_bulk_offers', {
    _status: filter === 'all' ? null : filter,
  })
  return { error: error?.message ?? null, rows: (data ?? []) as Offer[] }
}

export default function AdminBulkOffers() {
  const [rows, setRows] = useState<Offer[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | OfferStatus>('all')
  const [active, setActive] = useState<Offer | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const apply = useCallback((d: Awaited<ReturnType<typeof fetchOffers>>) => {
    setError(d.error)
    setRows(d.rows)
    setLoading(false)
  }, [])

  const load = async () => {
    setLoading(true); setError(null)
    apply(await fetchOffers(filter))
  }

  useEffect(() => {
    let active = true
    void fetchOffers(filter).then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [filter, apply])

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
    setActive(null); setNote('')
    void load()
  }

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
        <div>
          <Typography variant="h3" component="h2">Bulk offers</Typography>
          <Typography variant="body2" color="text.secondary">Review bulk purchase offers. Accepting records a commercial decision; fulfilment/settlement is handled outside this workflow.</Typography>
        </div>
        <TextField select size="small" label="Status" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} sx={{ minWidth: 180 }}>
          <MenuItem value="all">All</MenuItem>
          {['pending','under_review','accepted','rejected','cancelled'].map((s) => <MenuItem key={s} value={s}>{s.replace('_', ' ')}</MenuItem>)}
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
                    {(r.status === 'pending' || r.status === 'under_review') && (
                      <Button size="small" variant="outlined" onClick={() => { setActive(r); setNote(r.admin_note ?? '') }}>Review</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Dialog open={!!active} onClose={() => !busy && setActive(null)} fullWidth maxWidth="sm">
        <DialogTitle>Review bulk offer</DialogTitle>
        <DialogContent>
          {active && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2"><strong>{active.buyer_name}</strong> — {active.commodity_name} — {formatKg(active.quantity_grams)} @ {formatUGX(active.offered_price_per_kg_ugx)}/kg</Typography>
              {active.notes && <Alert severity="info">Buyer note: {active.notes}</Alert>}
              <TextField label="Admin note (required for accept/reject)" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} fullWidth />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1, flexWrap: 'wrap' }}>
          <Button onClick={() => setActive(null)} disabled={busy}>Close</Button>
          <Button onClick={() => void decide('under_review')} disabled={busy}>Mark under review</Button>
          <Button color="error" onClick={() => void decide('rejected')} disabled={busy || !note.trim()}>Reject</Button>
          <Button variant="contained" color="success" onClick={() => void decide('accepted')} disabled={busy || !note.trim()}>Accept</Button>
        </DialogActions>
      </Dialog>
    </Stack>
  )
}
