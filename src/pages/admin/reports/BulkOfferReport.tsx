import { useEffect, useState } from 'react'
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { dateTime, formatKg, formatUGX } from '../../../lib/format'
import type { BulkOfferReportRow } from '../../../lib/types'
import { Cells } from './Cells'
import { useRange } from './useRange'

// ---------------------------------------------------------------------------

export function BulkOfferReport() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<BulkOfferReportRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_bulk_offers', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as BulkOfferReportRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const exportCsv = () => downloadCsv(`luba-bulk-offers-${from}-to-${to}.csv`, [
    ['Created', 'Status', 'Buyer', 'Email', 'Commodity', 'Hub', 'Quantity (kg)', 'Offer UGX/kg', 'Notes', 'Admin note', 'Decided at'],
    ...rows.map((r) => [r.created_at, r.status, r.buyer_name, r.buyer_email, r.commodity_name, r.hub_name, r.quantity_grams / 1000, r.offered_price_per_kg_ugx, r.notes, r.admin_note, r.decided_at]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No bulk offers in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <Cells>Created</Cells><Cells>Buyer</Cells><Cells>Commodity</Cells><Cells>Hub</Cells>
                <Cells right>Quantity</Cells><Cells right>Offer / kg</Cells><Cells>Status</Cells><Cells>Decided</Cells><TableCell>Note</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <Cells>{dateTime(r.created_at)}</Cells>
                  <TableCell><Typography variant="body2">{r.buyer_name}</Typography><Typography variant="caption" color="text.secondary">{r.buyer_email}</Typography></TableCell>
                  <Cells>{r.commodity_name}</Cells><Cells>{r.hub_name ?? 'Any'}</Cells>
                  <Cells right>{formatKg(r.quantity_grams)}</Cells><Cells right>{formatUGX(r.offered_price_per_kg_ugx)}</Cells>
                  <Cells><Chip size="small" label={r.status.replace('_', ' ')} color={r.status === 'accepted' ? 'success' : r.status === 'rejected' ? 'error' : r.status === 'pending' ? 'warning' : 'default'} /></Cells>
                  <Cells>{r.decided_at ? dateTime(r.decided_at) : '—'}</Cells>
                  <TableCell>{r.admin_note ?? r.notes ?? ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}
