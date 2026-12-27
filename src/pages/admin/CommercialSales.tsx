import { useEffect, useState } from 'react'
import {
  Alert, Button, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Typography,
} from '@mui/material'
import ManualSaleDialog from './ManualSaleDialog'
import { useAuth } from '../../auth/AuthProvider'
import { supabase } from '../../lib/supabase'
import { dateTime, formatKg, formatUGX } from '../../lib/format'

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

const statusColor = (s: CommercialSale['status']) => ({
  draft: 'default', confirmed: 'info', fulfilled: 'success', cancelled: 'default',
}[s] as 'default' | 'info' | 'success')

export default function CommercialSales() {
  const [rows, setRows] = useState<CommercialSale[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const isAdmin = useAuth().hasRole('platform_admin')
  const [recording, setRecording] = useState(false)
  const [version, setVersion] = useState(0)

  useEffect(() => {
    let alive = true
    void (async () => {
      const { data, error: e } = await supabase.rpc('list_commercial_sales', { _limit: 200 })
      if (!alive) return
      setError(e?.message ?? null)
      setRows((data ?? []) as CommercialSale[])
      setLoading(false)
    })()
    return () => { alive = false }
  }, [version])

  const totalUgx = rows.filter((r) => r.status !== 'cancelled').reduce((n, r) => n + (r.total_ugx ?? 0), 0)
  const totalGrams = rows.filter((r) => r.status !== 'cancelled').reduce((n, r) => n + (r.quantity_grams ?? 0), 0)

  return (
    <Stack spacing={2}>
      <div>
        <Typography variant="h3" component="h2">Commercial sales</Typography>
        <Typography variant="body2" color="text.secondary">
          Commercial sales recorded from fulfilled bulk offers and manual admin entries.
        </Typography>
      </div>

      {isAdmin && (
        <div><Button variant="contained" onClick={() => setRecording(true)}>Record a sale</Button></div>
      )}
      {recording && (
        <ManualSaleDialog onClose={() => setRecording(false)}
          onDone={() => { setRecording(false); setVersion((v) => v + 1) }} />
      )}

      {loading && <LinearProgress />}
      {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}

      {!loading && rows.length > 0 && (
        <Paper sx={{ p: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={3}>
            <div>
              <Typography variant="body2" color="text.secondary">Sales (non-cancelled)</Typography>
              <Typography variant="h6">{rows.filter((r) => r.status !== 'cancelled').length}</Typography>
            </div>
            <div>
              <Typography variant="body2" color="text.secondary">Total quantity</Typography>
              <Typography variant="h6">{formatKg(totalGrams)}</Typography>
            </div>
            <div>
              <Typography variant="body2" color="text.secondary">Total value</Typography>
              <Typography variant="h6">{formatUGX(totalUgx)}</Typography>
            </div>
          </Stack>
        </Paper>
      )}

      {!loading && rows.length === 0 && !error && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No commercial sales recorded yet.</Typography></Paper>
      )}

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
                <TableCell align="right">Price/kg</TableCell>
                <TableCell align="right">Total</TableCell>
                <TableCell>Source</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Reference / notes</TableCell>
                <TableCell>Recorded by</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((s) => (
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
                  <TableCell><Chip size="small" color={statusColor(s.status)} label={s.status} /></TableCell>
                  <TableCell sx={{ maxWidth: 240 }}>
                    <Typography variant="body2">{s.payment_reference ?? '—'}</Typography>
                    {s.notes && <Typography variant="caption" color="text.secondary">{s.notes}</Typography>}
                  </TableCell>
                  <TableCell>{s.created_by_name ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}
